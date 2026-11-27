'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { CheckIcon, CopyIcon, KeyRoundIcon, PlusIcon, Trash2Icon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

import { createApiKey, revokeApiKey } from '@/actions/api-keys/manage-api-keys';

type ApiKeyItem = {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string;
  lastUsedAt: Date | null;
  createdAt: Date;
};

export default function ApiKeysSection({ initialKeys }: { initialKeys: ApiKeyItem[] }) {
  const [keys, setKeys] = useState<ApiKeyItem[]>(initialKeys);
  const [newName, setNewName] = useState('');
  const [freshSecret, setFreshSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const createMutation = useMutation({
    mutationFn: () => createApiKey(newName || 'MCP & API Key'),
    onSuccess: (created) => {
      setFreshSecret(created.rawKey);
      setKeys((prev) => [
        {
          id: created.id,
          name: created.name,
          keyPrefix: created.keyPrefix,
          scopes: created.scopes,
          lastUsedAt: null,
          createdAt: created.createdAt,
        },
        ...prev,
      ]);
      setNewName('');
      toast.success('API key created — copy it now, it will not be shown again.');
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeApiKey(id),
    onSuccess: (_, id) => {
      setKeys((prev) => prev.filter((k) => k.id !== id));
      toast.success('API key revoked');
    },
    onError: () => toast.error('Failed to revoke API key'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <KeyRoundIcon size={18} className="stroke-primary" />
            MCP & Public API Keys
          </h2>
          <p className="text-sm text-muted-foreground">
            Authenticate external AI agents at <code>/api/mcp</code> or call published workflows via <code>/api/v1</code>.
          </p>
        </div>
        <div className="flex gap-2">
          <Input
            placeholder="Key label (e.g. Cursor MCP)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="w-52"
          />
          <Button
            className="gap-1.5"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            <PlusIcon size={16} />
            Create Key
          </Button>
        </div>
      </div>

      {freshSecret && (
        <Card className="p-4 border-emerald-500/50 bg-emerald-500/5 space-y-2">
          <p className="text-sm font-semibold text-emerald-500">
            New API key generated — copy and store it safely now (shown once):
          </p>
          <div className="flex gap-2">
            <Input readOnly value={freshSecret} className="font-mono text-xs" />
            <Button
              variant="secondary"
              size="sm"
              className="gap-1.5 shrink-0"
              onClick={async () => {
                await navigator.clipboard.writeText(freshSecret);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </Card>
      )}

      {keys.length === 0 ? (
        <Card className="w-full p-4 text-center text-sm text-muted-foreground">
          No active API keys yet. Create one to connect Claude Desktop, Cursor, or external apps via MCP.
        </Card>
      ) : (
        <div className="space-y-2">
          {keys.map((k) => (
            <Card key={k.id} className="w-full p-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="rounded-full bg-primary/10 w-8 h-8 flex items-center justify-center">
                  <KeyRoundIcon size={16} className="stroke-primary" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-sm">{k.name}</p>
                    <code className="text-xs text-muted-foreground">{k.keyPrefix}••••</code>
                    <Badge variant="outline" className="text-[10px]">
                      {k.scopes}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Created {formatDistanceToNow(new Date(k.createdAt), { addSuffix: true })}
                    {k.lastUsedAt
                      ? ` · Last used ${formatDistanceToNow(new Date(k.lastUsedAt), { addSuffix: true })}`
                      : ' · Never used'}
                  </p>
                </div>
              </div>
              <Button
                variant="destructive"
                size="sm"
                disabled={revokeMutation.isPending}
                onClick={() => revokeMutation.mutate(k.id)}
              >
                <Trash2Icon size={14} />
              </Button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
