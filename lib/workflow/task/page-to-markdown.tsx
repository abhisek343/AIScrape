import { FileTextIcon } from 'lucide-react';

import { TaskParamType, TaskType } from '@/types/task';
import { WorkflowTask } from '@/types/workflow';

export const PageToMarkdownTask = {
  type: TaskType.PAGE_TO_MARKDOWN,
  label: 'Page to Markdown',
  icon: (props) => <FileTextIcon className="stroke-emerald-400" {...props} />,
  isEntryPoint: false,
  credits: 1,
  inputs: [
    {
      name: 'Web page',
      type: TaskParamType.BROWSER_INSTANCE,
      required: true,
    },
    {
      name: 'Selector',
      type: TaskParamType.STRING,
      required: false,
      helperText: 'Optional CSS selector to scope conversion (defaults to body)',
    },
  ] as const,
  outputs: [
    {
      name: 'Markdown',
      type: TaskParamType.STRING,
    },
    {
      name: 'Web page',
      type: TaskParamType.BROWSER_INSTANCE,
    },
  ] as const,
} satisfies WorkflowTask;
