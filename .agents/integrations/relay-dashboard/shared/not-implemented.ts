/** Thrown by T0 interface stubs until the owning task implements them (ADR 067). T8b deletes this file. */
export class NotImplementedError extends Error {
  constructor(criterion: string) {
    super(`not implemented: ${criterion}`);
    this.name = "NotImplementedError";
  }
}
