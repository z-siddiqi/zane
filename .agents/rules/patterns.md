# Common Patterns

## Svelte 5 Store Pattern

```ts
class ExampleStore {
  value = $state(0);

  increment() {
    this.value += 1;
  }
}

function getStore(): ExampleStore {
  const global = globalThis as Record<string, unknown>;
  if (!global.__example_store__) {
    global.__example_store__ = new ExampleStore();
  }
  return global.__example_store__ as ExampleStore;
}

export const example = getStore();
```

## Derived State

```ts
const count = $state(0);
const doubled = $derived(count * 2);
```

## Calling Anchor (client)

```ts
const view = await socket.request<TaskView>("zane.task.open", { taskId });
```

## Adding a Zane method (Anchor)

Add the types to `shared/api.ts`, then a function in `services/anchor/src/rpc/` (or a handler in
`tasks.ts` for anything about tasks) and its line in `rpc/router.ts`. Throw an `Error` with a
message the user can read; the router turns it into a reply.

```ts
const local: Record<string, Handler> = {
  "zane.folders.list": listFolders,
};
```

## Engine events (Anchor)

Engines report changes as `TaskEvent`s; `tasks.ts` applies them. Keep engine-specific protocol
inside `engines/<name>/`, and keep translators pure so they can be tested.

```ts
emit({ type: "message", taskId, turnId, message });
```
