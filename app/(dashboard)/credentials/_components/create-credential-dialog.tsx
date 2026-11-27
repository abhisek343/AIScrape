'use client';

import { useCallback, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, ShieldEllipsis } from 'lucide-react';

import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import CustomDialogHeader from '@/components/custom-dialog-header';

import { createCredential } from '@/actions/credentials/create-credential';
import { createCredentialSchema, createCredentialSchemaType } from '@/schema/credentials';

type PresetMode = 'raw' | 'google' | 'openai' | 'anthropic' | 'openrouter' | 'openai-compatible';

const PROVIDER_DEFAULT_MODELS: Record<Exclude<PresetMode, 'raw'>, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-5',
  openrouter: 'google/gemini-2.5-flash',
  'openai-compatible': 'llama3.2',
};

export default function CreateCredentialDialog({ triggerText }: { triggerText?: string }) {
  const [open, setOpen] = useState(false);
  const [presetMode, setPresetMode] = useState<PresetMode>('raw');
  const [providerKey, setProviderKey] = useState('');
  const [providerModel, setProviderModel] = useState('');
  const [providerBaseUrl, setProviderBaseUrl] = useState('');

  const form = useForm<createCredentialSchemaType>({
    resolver: zodResolver(createCredentialSchema),
    defaultValues: { name: '', value: '' },
  });

  const { mutate, isPending } = useMutation({
    mutationFn: createCredential,
    onSuccess: () => {
      toast.success('Credential created successfully', { id: 'create-credential' });
      form.reset();
      setPresetMode('raw');
      setProviderKey('');
      setProviderModel('');
      setProviderBaseUrl('');
      setOpen(false);
    },
    onError: () => {
      toast.error('Failed to create credential', { id: 'create-credential' });
    },
  });

  const syncStructuredValue = useCallback(
    (mode: PresetMode, apiKey: string, model: string, baseUrl: string) => {
      if (mode === 'raw') return;
      const payload: Record<string, string> = {
        provider: mode,
        apiKey: apiKey.trim(),
      };
      if (model.trim()) payload.model = model.trim();
      if (baseUrl.trim()) payload.baseUrl = baseUrl.trim();
      form.setValue('value', JSON.stringify(payload), { shouldValidate: true });
    },
    [form]
  );

  const onSubmit = useCallback(
    (values: createCredentialSchemaType) => {
      toast.loading('Creating credential...', { id: 'create-credential' });
      mutate(values);
    },
    [mutate]
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>{triggerText ?? 'Create'}</Button>
      </DialogTrigger>
      <DialogContent className="px-0">
        <CustomDialogHeader icon={ShieldEllipsis} title="Create credential" />
        <div className="px-6">
          <Form {...form}>
            <form className="space-y-6 w-full" onSubmit={form.handleSubmit(onSubmit)}>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="flex gap-1 items-center">
                      Name
                      <p className="text-xs text-primary">(required)</p>
                    </FormLabel>
                    <FormControl>
                      <Input placeholder="e.g. Gemini Production or Claude Sonnet" {...field} />
                    </FormControl>
                    <FormDescription>
                      A unique descriptive name used to select this credential in workflow nodes.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="space-y-2">
                <FormLabel>Credential Format</FormLabel>
                <Select
                  value={presetMode}
                  onValueChange={(next) => {
                    const nextMode = next as PresetMode;
                    setPresetMode(nextMode);
                    if (nextMode !== 'raw') {
                      const defaultModel = PROVIDER_DEFAULT_MODELS[nextMode];
                      setProviderModel(defaultModel);
                      syncStructuredValue(nextMode, providerKey, defaultModel, providerBaseUrl);
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Choose credential type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="raw">Raw Secret / Auto-Detected API Key</SelectItem>
                    <SelectItem value="google">AI Provider: Google Gemini</SelectItem>
                    <SelectItem value="openai">AI Provider: OpenAI</SelectItem>
                    <SelectItem value="anthropic">AI Provider: Anthropic Claude</SelectItem>
                    <SelectItem value="openrouter">AI Provider: OpenRouter</SelectItem>
                    <SelectItem value="openai-compatible">AI Provider: Custom OpenAI-Compatible (Ollama/vLLM)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {presetMode !== 'raw' ? (
                <div className="space-y-3 rounded-lg border p-3 bg-muted/30">
                  <div className="space-y-1">
                    <FormLabel className="text-xs">API Key</FormLabel>
                    <Input
                      type="password"
                      placeholder="Paste provider API key"
                      value={providerKey}
                      onChange={(e) => {
                        setProviderKey(e.target.value);
                        syncStructuredValue(presetMode, e.target.value, providerModel, providerBaseUrl);
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <FormLabel className="text-xs">Default Model (optional)</FormLabel>
                    <Input
                      placeholder={PROVIDER_DEFAULT_MODELS[presetMode]}
                      value={providerModel}
                      onChange={(e) => {
                        setProviderModel(e.target.value);
                        syncStructuredValue(presetMode, providerKey, e.target.value, providerBaseUrl);
                      }}
                    />
                  </div>
                  {(presetMode === 'openai-compatible' || presetMode === 'openrouter') && (
                    <div className="space-y-1">
                      <FormLabel className="text-xs">Base URL</FormLabel>
                      <Input
                        placeholder={
                          presetMode === 'openrouter'
                            ? 'https://openrouter.ai/api/v1'
                            : 'http://localhost:11434/v1'
                        }
                        value={providerBaseUrl}
                        onChange={(e) => {
                          setProviderBaseUrl(e.target.value);
                          syncStructuredValue(presetMode, providerKey, providerModel, e.target.value);
                        }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <FormField
                  control={form.control}
                  name="value"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="flex gap-1 items-center">
                        Value
                        <p className="text-xs text-primary">(required)</p>
                      </FormLabel>
                      <FormControl>
                        <Textarea className="resize-none" {...field} />
                      </FormControl>
                      <FormDescription>
                        Encrypted with AES-256-GCM before storage. Gemini, OpenAI, Anthropic, and OpenRouter keys are auto-detected by prefix.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <Button type="submit" className="w-full" disabled={isPending}>
                {isPending ? <Loader2 className="animate-spin" /> : 'Proceed'}
              </Button>
            </form>
          </Form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
