import { BrainIcon } from 'lucide-react';

import { TaskParamType, TaskType } from '@/types/task';
import { WorkflowTask } from '@/types/workflow';

export const ExtractDataWithAiTask = {
  type: TaskType.EXTRACT_DATA_WITH_AI,
  label: 'Extract data with AI',
  icon: (props) => <BrainIcon className="stroke-rose-400" {...props} />,
  isEntryPoint: false,
  credits: 4,
  inputs: [
    {
      name: 'Content',
      type: TaskParamType.STRING,
      required: true,
    },
    {
      name: 'Credentials',
      type: TaskParamType.CREDENTIAL,
      required: false,
      helperText: 'Optional Gemini/OpenAI/Anthropic/OpenRouter key (defaults to platform Gemini)',
    },
    {
      name: 'Prompt',
      type: TaskParamType.STRING,
      required: true,
      variant: 'textarea',
    },
    {
      name: 'Output Schema',
      type: TaskParamType.STRING,
      required: false,
      variant: 'textarea',
      helperText: 'Optional JSON Schema for guaranteed structured JSON output',
    },
    {
      name: 'Model Override',
      type: TaskParamType.STRING,
      required: false,
      helperText: 'Optional model ID (e.g. gemini-2.5-flash, gpt-4.1-mini, claude-sonnet-4-5)',
    },
  ] as const,
  outputs: [
    {
      name: 'Extracted data',
      type: TaskParamType.STRING,
    },
  ] as const,
} satisfies WorkflowTask;
