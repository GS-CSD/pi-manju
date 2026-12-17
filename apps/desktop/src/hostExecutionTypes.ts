/** Compatibility result type consumed by the browser agent conversation.
 * No Electron or OS desktop executor is shipped by the web application. */
export type DesktopExecutionResult = {
  ok: boolean;
  status: "completed" | "failed" | "approval_required";
  action: "open_url" | "open_app" | "open_path" | "read_file" | "list_path" | "write_file" | "terminal_run" | "unsupported";
  target?: string; message: string; output?: string; error?: string;
};
