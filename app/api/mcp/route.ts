import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { authenticateApiKey } from '@/lib/auth/api-key';
import {
  enqueuePublishedWorkflowForApi,
  formatApiExecution,
  listPublishedWorkflowToolSpecs,
  waitForExecutionResult,
} from '@/lib/mcp/workflow-tools';
import prisma from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function handleMcpRequest(request: Request): Promise<Response> {
  const authResult = await authenticateApiKey(request, 'mcp:use');
  if (!authResult.ok) {
    return Response.json({ error: authResult.error }, { status: authResult.status });
  }

  const userId = authResult.key.userId;

  const server = new Server(
    {
      name: 'aiscrape-mcp',
      version: '2027.1.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const workflowSpecs = await listPublishedWorkflowToolSpecs(userId);

    return {
      tools: [
        {
          name: 'aiscrape_list_workflows',
          description: 'List all published AIScrape workflows available to this API key.',
          inputSchema: { type: 'object', properties: {}, required: [] },
        },
        {
          name: 'aiscrape_get_execution',
          description: 'Fetch status, structured outputs, and AI self-healing metadata for an execution ID.',
          inputSchema: {
            type: 'object',
            properties: {
              executionId: { type: 'string', description: 'Workflow execution ID' },
            },
            required: ['executionId'],
          },
        },
        ...workflowSpecs.map((spec) => ({
          name: spec.toolName,
          description: spec.description,
          inputSchema: spec.inputSchema,
        })),
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const toolName = req.params.name;
    const args = (req.params.arguments || {}) as Record<string, unknown>;

    if (toolName === 'aiscrape_list_workflows') {
      const specs = await listPublishedWorkflowToolSpecs(userId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              specs.map((s) => ({
                toolName: s.toolName,
                workflowId: s.workflowId,
                name: s.workflowName,
                description: s.description,
              })),
              null,
              2,
            ),
          },
        ],
      };
    }

    if (toolName === 'aiscrape_get_execution') {
      const executionId = typeof args.executionId === 'string' ? args.executionId : '';
      if (!executionId) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'executionId is required' }],
        };
      }
      const exec = await prisma.workflowExecution.findFirst({
        where: { id: executionId, userId },
        include: {
          phases: {
            orderBy: { number: 'asc' },
            select: {
              id: true,
              name: true,
              number: true,
              status: true,
              outputs: true,
              creditsConsumed: true,
              healMetadata: true,
            },
          },
        },
      });
      if (!exec) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Execution ${executionId} not found` }],
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(formatApiExecution(exec), null, 2) }],
      };
    }

    const specs = await listPublishedWorkflowToolSpecs(userId);
    const matched = specs.find((s) => s.toolName === toolName);
    if (!matched) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown MCP tool: ${toolName}` }],
      };
    }

    try {
      const execution = await enqueuePublishedWorkflowForApi({
        userId,
        workflowId: matched.workflowId,
        inputs: args,
        trigger: 'MCP',
      });

      const waited = await waitForExecutionResult(execution.id, userId, 45_000);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(waited, null, 2),
          },
        ],
      };
    } catch (error) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Workflow tool execution failed: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
      };
    }
  });

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => {});
  }
}

export async function POST(request: Request) {
  return handleMcpRequest(request);
}

export async function GET(request: Request) {
  return handleMcpRequest(request);
}

export async function DELETE(request: Request) {
  return handleMcpRequest(request);
}
