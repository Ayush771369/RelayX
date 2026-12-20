import { Card, CardContent, CardHeader, CardTitle } from '@/components/Card';
import { Button } from '@/components/Button';
import { User, Shield, Bell, Mail } from 'lucide-react';

export default function Settings() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted">Configure your account and notification preferences.</p>
      </div>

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
        </div>
      </div>
    </div>
  );
}
