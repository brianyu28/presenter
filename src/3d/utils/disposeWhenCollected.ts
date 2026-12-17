/**
 * Disposes of GPU resources once what they're for has been garbage collected. Editing a
 * presentation makes new objects without saying which ones they replace, so this is how the
 * resources for the old ones are freed.
 */
const registry = new FinalizationRegistry<{ dispose(): void }>((resource) => resource.dispose());

/**
 * Disposes of a resource once `owner` has been garbage collected. The resource can't refer to its
 * owner, or the owner would never be collected.
 */
export function disposeWhenCollected(owner: object, resource: { dispose(): void }): void {
  registry.register(owner, resource);
}
