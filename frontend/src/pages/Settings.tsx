import { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Button } from '@/components/Button';
import { User, Shield, Bell, Mail, Copy, Key, Trash2, RefreshCw, AlertTriangle } from 'lucide-react';
import { api } from '@/lib/api';
import { useApiKey } from '@/context/ApiKeyContext';

interface Project {
  Id: string;
  name: string;
  status: string;
}

interface ApiKey {
  Id: string;
  keyPrefix: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

type LoadingKey = 'generate' | 'list' | 'revoke' | 'rotate';

export default function Settings() {
  const { apiKey, setApiKey } = useApiKey();
  const [projects, setProjects] = useState<Project[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState<Record<LoadingKey, boolean>>({
    generate: false,
    list: false,
    revoke: false,
    rotate: false,
  });
  const [error, setError] = useState<string | null>(null);

  const isLoading = (key: LoadingKey) => !!loading[key];

  // Fetch projects on mount; pre-select the first project.
  useEffect(() => {
    let cancelled = false;
    const fetchProjects = async () => {
      setError(null);
      try {
        const response = await api.get('/projects');
        const data: Project[] = response.data.data;
        if (!cancelled) {
          setProjects(data);
          if (data.length > 0 && !selectedProjectId) {
            setSelectedProjectId(data[0].Id);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err.response?.data?.message || 'Failed to load projects');
        }
      }
    };
    fetchProjects();
    return () => {
      cancelled = true;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Load API keys for the selected project.
  useEffect(() => {
    if (!selectedProjectId) {
      setApiKeys([]);
      return;
    }
    let cancelled = false;
    const fetchKeys = async () => {
      setError(null);
      setLoading((prev) => ({ ...prev, list: true }));
      try {
        const response = await api.get(`/projects/${selectedProjectId}/apikeys`);
        if (!cancelled) {
          setApiKeys(response.data.data);
        }
      } catch (err: any) {
        setError(err.response?.data?.message || 'Failed to load API keys');
      } finally {
        if (!cancelled) {
          setLoading((prev) => ({ ...prev, list: false }));
        }
      }
    };
    fetchKeys();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  const handleGenerateApiKey = useCallback(async () => {
    if (!selectedProjectId) {
      setError('Please select a project first');
      return;
    }
    setError(null);
    setLoading((prev) => ({ ...prev, generate: true }));
    try {
      const response = await api.post(`/projects/${selectedProjectId}/apikeys`);
      const newKey: string = response.data.apiKey;
      setApiKey(newKey);
      setRevealedKey(newKey);
      // Refresh the keys list so the new key appears.
      const listResponse = await api.get(`/projects/${selectedProjectId}/apikeys`);
      setApiKeys(listResponse.data.data);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to generate API key');
    } finally {
      setLoading((prev) => ({ ...prev, generate: false }));
    }
  }, [selectedProjectId, setApiKey]);

  const handleRevoke = useCallback(
    async (apiKeyId: string) => {
      if (!window.confirm('Revoke this API key? This cannot be undone.')) return;
      setError(null);
      setLoading((prev) => ({ ...prev, revoke: true }));
      try {
        await api.delete(`/projects/${selectedProjectId}/apikeys/${apiKeyId}`);
        const listResponse = await api.get(`/projects/${selectedProjectId}/apikeys`);
        setApiKeys(listResponse.data.data);
        if (revealedKey) setRevealedKey(null);
      } catch (err: any) {
        setError(err.response?.data?.message || 'Failed to revoke API key');
      } finally {
        setLoading((prev) => ({ ...prev, revoke: false }));
      }
    },
    [selectedProjectId, revealedKey]
  );

  const handleRotate = useCallback(
    async (apiKeyId: string) => {
      if (
        !window.confirm(
          'Rotate this API key? You will receive a new key and the old key will be revoked.'
        )
      )
        return;
      setError(null);
      setLoading((prev) => ({ ...prev, rotate: true }));
      try {
        const response = await api.post(
          `/projects/${selectedProjectId}/apikeys/${apiKeyId}/rotate`
        );
        const newKey: string = response.data.data.apiKey;
        setApiKey(newKey);
        setRevealedKey(newKey);
        const listResponse = await api.get(`/projects/${selectedProjectId}/apikeys`);
        setApiKeys(listResponse.data.data);
      } catch (err: any) {
        setError(err.response?.data?.message || 'Failed to rotate API key');
      } finally {
        setLoading((prev) => ({ ...prev, rotate: false }));
      }
    },
    [selectedProjectId, setApiKey]
  );

  const handleCopy = useCallback((key: string) => {
    navigator.clipboard.writeText(key);
    setError('Key copied to clipboard');
    setTimeout(() => setError(null), 3000);
  }, []);

  const maskKey = (prefix: string) => prefix;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted">Configure your account and notification preferences.</p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 rounded-md bg-destructive-bg text-destructive-text text-sm border border-destructive"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <nav className="lg:col-span-1 space-y-1">
          <a
            href="#profile"
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-accent bg-accent-bg"
          >
            <User className="h-4 w-4" /> Profile
          </a>
          <a
            href="#api-keys"
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:text-foreground hover:bg-muted-bg transition-colors"
          >
            <Shield className="h-4 w-4" /> API Keys
          </a>
          <a
            href="#notifications"
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:text-foreground hover:bg-muted-bg transition-colors"
          >
            <Bell className="h-4 w-4" /> Notification Preferences
          </a>
          <a
            href="#appearance"
            className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:text-foreground hover:bg-muted-bg transition-colors"
          >
            <Mail className="h-4 w-4" /> Email Settings
          </a>
        </nav>

        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Profile</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Full Name</label>
                  <input
                    type="text"
                    defaultValue="Developer"
                    className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Email Address</label>
                  <input
                    type="email"
                    defaultValue="developer@example.com"
                    className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Organization</label>
                  <input
                    type="text"
                    placeholder="Optional"
                    className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground">Timezone</label>
                  <select
                    className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  >
                    <option>UTC</option>
                    <option>America/New_York</option>
                    <option>Europe/London</option>
                    <option>Asia/Tokyo</option>
                  </select>
                </div>
              </div>
              <Button variant="secondary" size="sm">
                Save Changes
              </Button>
            </CardContent>
          </Card>

          {/* API Keys Management Section */}
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>API Keys</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted">
                Generate API keys for your projects. Each key is tied to a specific project
                and can be revoked at any time.
              </p>

              {/* Active key indicator */}
              {apiKey && (
                <div className="rounded-md bg-muted-bg border border-border p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Key className="h-4 w-4 text-muted" />
                    <span className="text-xs font-medium text-muted uppercase tracking-wider">
                      Active API key
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-foreground truncate">{apiKey}</span>
                    <button
                      onClick={() => handleCopy(apiKey)}
                      className="text-muted hover:text-accent transition-colors"
                      aria-label="Copy active key"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}

              {/* Revealed key banner (shown right after generate/rotate) */}
              {revealedKey && (
                <div className="rounded-md bg-accent-bg border border-accent/50 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle className="h-4 w-4 text-accent" />
                    <span className="text-xs font-medium text-accent uppercase tracking-wider">
                      Key revealed — copy it now
                    </span>
                  </div>
                  <div className="mb-2">
                    <span className="text-xs font-mono text-foreground truncate">{revealedKey}</span>
                  </div>
                  <button
                    onClick={() => handleCopy(revealedKey)}
                    className="text-xs text-accent hover:underline flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" /> Copy to clipboard
                  </button>
                  <p className="text-xs text-muted mt-2">
                    You will not see this key again. Store it securely.
                  </p>
                </div>
              )}

              {/* API Key List */}
              <div>
                <h3 className="text-xs font-medium text-muted uppercase tracking-wider mb-3">
                  Existing API Keys
                </h3>
                <div className="space-y-3" id="api-keys-list">
                  {apiKeys.length === 0 && selectedProjectId ? (
                    <p className="text-xs text-muted text-center" id="no-keys-message">
                      No API keys found. Generate one below.
                    </p>
                  ) : (
                    apiKeys.map((key) => (
                      <div
                        key={key.Id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-md border border-border bg-muted-bg"
                      >
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-mono text-foreground truncate">
                            {maskKey(key.keyPrefix)}
                          </div>
                          <div className="text-xs text-muted truncate">
                            {key.createdAt}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <span
                            className={`text-xs px-2 py-0.5 rounded ${
                              key.status === 'ACTIVE'
                                ? 'bg-success-bg text-success-text border border-success'
                                : 'bg-destructive-bg text-destructive-text border border-destructive'
                            }`}
                          >
                            {key.status}
                          </span>
                          {key.status === 'ACTIVE' && (
                            <>
                              <button
                                onClick={() => handleRotate(key.Id)}
                                disabled={isLoading('rotate')}
                                className="text-xs text-accent hover:underline"
                                aria-label="Rotate API key"
                              >
                                <RefreshCw className="h-3 w-3" /> Rotate
                              </button>
                              <button
                                onClick={() => handleRevoke(key.Id)}
                                disabled={isLoading('revoke')}
                                className="text-xs text-destructive hover:underline ml-2"
                                aria-label="Revoke API key"
                              >
                                <Trash2 className="h-3 w-3" /> Revoke
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Create New API Key Form */}
              {!projects.length ? (
                <div className="rounded-md bg-muted-bg border border-border p-3">
                  <p className="text-sm text-muted">
                    No projects found. Create a project first in the Projects page.
                  </p>
                </div>
              ) : (
                <div>
                  <h3 className="text-xs font-medium text-muted uppercase tracking-wider mb-3">
                    Generate API Key
                  </h3>
                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-medium text-foreground">Select Project</label>
                      <select
                        value={selectedProjectId}
                        onChange={(e) => setSelectedProjectId(e.target.value)}
                        className="px-3 py-2 bg-muted-bg border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                      >
                        <option value="">-- Select a project --</option>
                        {projects.map((project) => (
                          <option key={project.Id} value={project.Id}>
                            {project.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isLoading('generate') || !selectedProjectId}
                      onClick={handleGenerateApiKey}
                    >
                      {isLoading('generate') ? 'Generating…' : 'Generate API Key'}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
