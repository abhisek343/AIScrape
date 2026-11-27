import { AccessibilityIcon } from 'lucide-react';

import { TaskParamType, TaskType } from '@/types/task';
import { WorkflowTask } from '@/types/workflow';

export const A11ySnapshotTask = {
  type: TaskType.A11Y_SNAPSHOT,
  label: 'Accessibility Snapshot',
  icon: (props) => <AccessibilityIcon className="stroke-cyan-400" {...props} />,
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
      helperText: 'Optional root selector (defaults to body)',
    },
  ] as const,
  outputs: [
    {
      name: 'Snapshot',
      type: TaskParamType.STRING,
    },
    {
      name: 'Web page',
      type: TaskParamType.BROWSER_INSTANCE,
    },
  ] as const,
} satisfies WorkflowTask;
