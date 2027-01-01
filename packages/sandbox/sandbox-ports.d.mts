export interface SandboxPortCall {
  portName: string;
  methodName: string;
  sandbox: true;
  payload: unknown;
}

export function createSandboxPorts(options?: {
  onCall?: (call: SandboxPortCall) => void | Promise<void>;
}): Readonly<Record<string, Readonly<Record<string, (input?: Record<string, unknown>) => Promise<Record<string, unknown>>>>>>;
