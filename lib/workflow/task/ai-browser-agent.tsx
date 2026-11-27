import { BotIcon } from 'lucide-react';

import { TaskParamType, TaskType } from '@/types/task';
import { WorkflowTask } from '@/types/workflow';

export const AiBrowserAgentTask = {
  type: TaskType.AI_BROWSER_AGENT,
  label: 'AI Browser Agent',
  icon: (props) => <BotIcon className="stroke-violet-400" {...props} />,
  isEntryPoint: false,
  credits: 10,
  inputs: [
    {
      name: 'Web page',
      type: TaskParamType.BROWSER_INSTANCE,
      required: true,
    },
    {
      name: 'Goal',
      type: TaskParamType.STRING,
      required: true,
      variant: 'textarea',
      helperText: 'Describe the browser actions & data to collect (bounded by Max Steps)',
    },
    {
      name: 'Max Steps',
      type: TaskParamType.SELECT,
      required: false,
      hideHandle: true,
      options: [
        { label: '3 steps (Fast)', value: '3' },
        { label: '5 steps (Balanced)', value: '5' },
        { label: '8 steps (Deep)', value: '8' },
      ],
    },
    {
      name: 'Credentials',
      type: TaskParamType.CREDENTIAL,
      required: false,
      helperText: 'Optional AI provider credential (defaults to platform Gemini)',
    },
    {
      name: 'Output Schema',
      type: TaskParamType.STRING,
      required: false,
      variant: 'textarea',
      helperText: 'Optional JSON Schema for structured final output',
    },
  ] as const,
  outputs: [
    {
      name: 'Web page',
      type: TaskParamType.BROWSER_INSTANCE,
    },
    {
      name: 'Result',
      type: TaskParamType.STRING,
    },
    {
      name: 'Trace',
      type: TaskParamType.STRING,
    },
  ] as const,
} satisfies WorkflowTask;
