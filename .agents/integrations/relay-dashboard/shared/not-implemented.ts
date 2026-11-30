/** Thrown by T0 interface stubs until the owning task implements them (ADR 067). The task that removes #48's last marker deletes this file again (D61). */
export class NotImplementedError extends Error {
  constructor(criterion: string) {
    super(`not implemented: ${criterion}`);
    this.name = "NotImplementedError";
  }
}
