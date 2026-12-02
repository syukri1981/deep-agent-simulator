import "server-only";
import { Annotation, Command, END, START, StateGraph, interrupt } from "@langchain/langgraph";
import { LibSQLCheckpointSaver } from "./checkpoint-saver";
import { reduceWorkingTodos, type WorkingTodo } from "./todos";

export function isDeepAgentCoreEnabled(): boolean {
  return process.env.DEEPAGENT_CORE_ENABLED === "true";
}

export interface ApprovalInterruptPayload {
  requestId: string;
  toolName: string;
  argumentHash: string;
  principalId: string;
  sessionId: string;
  agentId: number;
}

export interface ApprovalResumePayload {
  requestId: string;
  status: string;
  resultText: string;
}

export const DeepAgentState = Annotation.Root({
  sessionId: Annotation<string>,
  agentId: Annotation<number>,
  principalId: Annotation<string>,
  userMessage: Annotation<string>,
  assistantReply: Annotation<string>,
  todos: Annotation<WorkingTodo[]>({
    reducer: reduceWorkingTodos,
    default: () => [],
  }),
  pendingApproval: Annotation<ApprovalInterruptPayload | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
});

export type DeepAgentStateType = typeof DeepAgentState.State;

let cachedSaver: LibSQLCheckpointSaver | null = null;
export function getLibSQLCheckpointSaver(): LibSQLCheckpointSaver {
  if (!cachedSaver) {
    cachedSaver = new LibSQLCheckpointSaver();
  }
  return cachedSaver;
}

export function buildDurableChatGraph() {
  const workflow = new StateGraph(DeepAgentState)
    .addNode("agent_turn", async (state: DeepAgentStateType) => {
      if (state.pendingApproval) {
        const resumed = interrupt<ApprovalInterruptPayload, ApprovalResumePayload>(state.pendingApproval);
        return {
          pendingApproval: null,
          assistantReply: `Resumed after approval (${resumed.status}): ${resumed.resultText}`,
        };
      }
      return {
        assistantReply: state.assistantReply || `Processed: ${state.userMessage.slice(0, 200)}`,
      };
    })
    .addEdge(START, "agent_turn")
    .addEdge("agent_turn", END);

  return workflow.compile({ checkpointer: getLibSQLCheckpointSaver() });
}

export async function resumeDurableChatGraph(input: {
  threadId: string;
  resume: ApprovalResumePayload;
}) {
  const graph = buildDurableChatGraph();
  return graph.invoke(new Command({ resume: input.resume }), {
    configurable: { thread_id: input.threadId },
  });
}
