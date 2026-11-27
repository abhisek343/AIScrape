'use client';

import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckIcon, CopyIcon, KeyRoundIcon, PlugZapIcon, TerminalIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { createApiKey } from '@/actions/api-keys/manage-api-keys';

interface Props {
  workflowId: string;
  workflowName: string;
  isPublished: boolean;
}

function buildToolName(name: string, id: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const suffix = id.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, '');
  return `aiscrape_${slug || 'workflow'}_${suffix || 'run'}`;
}

export default function McpConnectDialog({ workflowId, workflowName, isPublished }: Props) {
  const [open, setOpen] = useState(false);
  const [keyName, setKeyName] = useState(`${workflowName} MCP Key`.slice(0, 60));
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-aiscrape-host';
  const apiKeyPlaceholder = generatedKey || '<YOUR_AISCRAPE_API_KEY>';
  const toolName = useMemo(() => buildToolName(workflowName, workflowId), [workflowName, workflowId]);

  const mcpConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            aiscrape: {
              url: `${origin}/api/mcp`,
              headers: {
                Authorization: `Bearer ${apiKeyPlaceholder}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [origin, apiKeyPlaceholder],
  );

  const curlSnippet = useMemo(
    () =>
      [
        `curl -X POST "${origin}/api/v1/workflows/${workflowId}/run" \\`,
        `  -H "Authorization: Bearer ${apiKeyPlaceholder}" \\`,
        `  -H "Content-Type: application/json" \\`,
        `  -d '{"mode":"sync","inputs":{"Website Url":"https://example.com"}}'`,
      ].join('\n'),
    [origin, workflowId, apiKeyPlaceholder],
  );

  const createKeyMutation = useMutation({
    mutationFn: () => createApiKey(keyName || 'MCP Key', 'workflows:run,mcp:use'),
    onSuccess: (created) => {
      setGeneratedKey(created.rawKey);
      toast.success('Scoped API key created! Copy it now — it is shown once.');
    },
    onError: (err: Error) => {
      toast.error(err.message || 'Failed to create API key');
    },
  });

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      toast.error('Clipboard copy failed');
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5" disabled={!isPublished}>
          <PlugZapIcon size={15} className="stroke-emerald-500" />
          <span>MCP / API</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PlugZapIcon size={18} className="stroke-emerald-500" />
            Connect AI Agents (MCP) & Public API
          </DialogTitle>
          <DialogDescription>
            This published workflow is automatically exposed as an MCP tool (
            <code className="text-xs font-mono text-primary">{toolName}</code>) and REST API endpoint.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Quick API Key Generator */}
          <div className="rounded-lg border p-3 bg-muted/30 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <KeyRoundIcon size={14} />
                Scoped API Key (workflows:run, mcp:use)
              </span>
              <Badge variant="outline" className="text-[10px]">
                SHA-256 Hashed
              </Badge>
            </div>
            <div className="flex gap-2">
              <Input
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Key name (e.g. Claude Desktop)"
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                className="h-8 shrink-0"
                disabled={createKeyMutation.isPending}
                onClick={() => createKeyMutation.mutate()}
              >
                {createKeyMutation.isPending ? 'Creating...' : 'Generate Key'}
              </Button>
            </div>
            {generatedKey && (
              <div className="flex items-center gap-2 pt-1">
                <Input readOnly value={generatedKey} className="h-8 font-mono text-xs bg-background" />
                <Button
                  size="icon"
                  variant="secondary"
                  className="h-8 w-8 shrink-0"
                  onClick={() => copyText('raw-key', generatedKey)}
                >
                  {copiedId === 'raw-key' ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                </Button>
              </div>
            )}
          </div>

          <Tabs defaultValue="mcp">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="mcp" className="gap-1.5">
                <PlugZapIcon size={14} />
                MCP Server (Claude / Cursor / Gemini)
              </TabsTrigger>
              <TabsTrigger value="rest" className="gap-1.5">
                <TerminalIcon size={14} />
                Public REST API v1
              </TabsTrigger>
            </TabsList>

            <TabsContent value="mcp" className="space-y-2 pt-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Add to your MCP client config (Streamable HTTP):</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 text-xs"
                  onClick={() => copyText('mcp-json', mcpConfigJson)}
                >
                  {copiedId === 'mcp-json' ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  Copy JSON
                </Button>
              </div>
              <pre className="rounded-md bg-zinc-950 text-zinc-100 p-3 text-xs overflow-x-auto font-mono">
                {mcpConfigJson}
              </pre>
            </TabsContent>

            <TabsContent value="rest" className="space-y-2 pt-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Trigger synchronously or switch to &quot;async&quot; for queued webhook polling:</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 text-xs"
                  onClick={() => copyText('curl', curlSnippet)}
                >
                  {copiedId === 'curl' ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  Copy cURL
                </Button>
              </div>
              <pre className="rounded-md bg-zinc-950 text-zinc-100 p-3 text-xs overflow-x-auto font-mono">
                {curlSnippet}
              </pre>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
