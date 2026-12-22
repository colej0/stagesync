export function connectionHealth(input: {
  status: "CONNECTED" | "DISCONNECTED";
  sourceUninstalled: boolean;
  destinationUninstalled: boolean;
  sourceSession: boolean;
  destinationSession: boolean;
}): { state: "healthy" | "disconnected" | "reauth_required"; detail: string } {
  if (input.status === "DISCONNECTED") {
    return { state: "disconnected", detail: "This pair is disconnected. History is kept." };
  }
  if (input.sourceUninstalled || input.destinationUninstalled || !input.sourceSession || !input.destinationSession) {
    return {
      state: "reauth_required",
      detail: "One of the stores needs to open StageSync again so its offline session can refresh.",
    };
  }
  return { state: "healthy", detail: "Both stores have an offline session and the pair is connected." };
}
