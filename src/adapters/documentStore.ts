import type { EntityMemoryStore, PriorResolutionDocument } from "../types.js";

export class InMemoryDocumentMemoryStore implements EntityMemoryStore {
  private readonly docs = new Map<string, PriorResolutionDocument>();

  private keyFor(entityKey: string, watchlistId: string): string {
    return `${entityKey}::${watchlistId}`;
  }

  async findOne(filter: { entityKey: string; watchlistId: string }): Promise<PriorResolutionDocument | null> {
    const found = this.docs.get(this.keyFor(filter.entityKey, filter.watchlistId));
    return found ? { ...found } : null;
  }

  async upsert(filter: { entityKey: string; watchlistId: string }, doc: PriorResolutionDocument): Promise<void> {
    this.docs.set(this.keyFor(filter.entityKey, filter.watchlistId), { ...doc });
  }
}
