/**
 * Flow Automation Diagnostic Logger
 */

export type FlowLogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

export class FlowAutomationLogger {
  private prefix: string;

  constructor(prefix: string = "[FlowAutomation]") {
    this.prefix = prefix;
  }

  public debug(message: string, ...meta: any[]): void {
    if (process.env.FLOW_DEBUG) {
      console.log(`${this.prefix} [DEBUG] ${message}`, ...meta);
    }
  }

  public info(message: string, ...meta: any[]): void {
    console.log(`${this.prefix} [INFO] ${message}`, ...meta);
  }

  public warn(message: string, ...meta: any[]): void {
    console.warn(`${this.prefix} [WARN] ${message}`, ...meta);
  }

  public error(message: string, ...meta: any[]): void {
    console.error(`${this.prefix} [ERROR] ${message}`, ...meta);
  }
}

export const flowLogger = new FlowAutomationLogger();
