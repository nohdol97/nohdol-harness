/** Thrown by T0 interface stubs until the owning task implements them (ADR 067). #45 T8b deletes this file again. */
export class NotImplementedError extends Error {
  constructor(criterion: string) {
    super(`not implemented: ${criterion}`);
    this.name = "NotImplementedError";
  }
}
