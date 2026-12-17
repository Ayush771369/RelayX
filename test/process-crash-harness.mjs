import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export function createHarness({ testRunId, redisUrl, databaseUrl, processLog }) {
    const tracked = new Map();
    mkdirSync(dirname(processLog), { recursive: true });

    function event(role, pid, parentPid, event, details = {}) {
        const record = {
            testRunId,
            processRole: role,
            pid,
            parentPid,
            event,
            timestamp: new Date().toISOString(),
            ...details
        };
        appendFileSync(processLog, JSON.stringify(record) + '\n');
    }

    function windowsDescendants(rootPid) {
        const csv = execFileSync('powershell.exe', [
            '-NoProfile', '-Command',
            `Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Csv -NoTypeInformation`
        ], { encoding: 'utf8', windowsHide: true });
        const lines = csv.split(/\r?\n/).filter(Boolean);
        const processes = [];
        for (const line of lines.slice(1)) {
            const match = line.match(/"(\d+)","(\d+)","([^"]*)","([^"]*)"/);
            if (match) processes.push({ pid: Number(match[1]), parentPid: Number(match[2]), name: match[3], commandLine: match[4] });
        }
        const descendants = [];
        const frontier = [rootPid];
        while (frontier.length) {
            const parent = frontier.shift();
            for (const process of processes) {
                if (process.parentPid === parent) {
                    descendants.push(process);
                    frontier.push(process.pid);
                }
            }
        }
        return descendants;
    }

    function processExists(pid) {
        try {
            const result = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
            return /\b\d+\b/.test(result) && !result.includes('INFO: No tasks');
        } catch {
            return false;
        }
    }

    async function start({ role, script, args = [], env = {}, cwd = process.cwd() }) {
        const child = spawn(process.execPath, [script, ...args], {
            cwd,
            env: { ...process.env, DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, ...env },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        tracked.set(role, child);
        event(role, child.pid, process.pid, 'started', { script, args, startupToken: randomUUID() });
        child.stdout.on('data', chunk => event(role, child.pid, process.pid, 'stdout', { text: chunk.toString().trim() }));
        child.stderr.on('data', chunk => event(role, child.pid, process.pid, 'stderr', { text: chunk.toString().trim() }));
        child.once('exit', (code, signal) => event(role, child.pid, process.pid, 'exit', { code, signal }));
        return child;
    }

    async function terminate(role, child) {
        if (!child) return;
        if (!processExists(child.pid)) {
            event(role, child.pid, process.pid, 'already_exited');
            return;
        }
        event(role, child.pid, process.pid, 'terminate_requested');
        try {
            execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
        } catch (error) {
            event(role, child.pid, process.pid, 'taskkill_error', { message: error.message });
        }
        for (let i = 0; i < 20; i++) {
            if (!processExists(child.pid)) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        const descendants = windowsDescendants(child.pid);
        event(role, child.pid, process.pid, 'termination_verified', {
            processExists: processExists(child.pid),
            descendants
        });
        if (processExists(child.pid)) throw new Error(`${role} pid ${child.pid} remains`);
        if (descendants.length) throw new Error(`${role} descendants remain`);
    }

    async function cleanup() {
        for (const [role, child] of tracked) {
            try {
                await terminate(role, child);
            } catch (error) {
                event(role, child?.pid, process.pid, 'cleanup_error', { message: error.message });
            }
        }
    }

    return { start, terminate, cleanup, event, tracked, processExists, windowsDescendants };
}
