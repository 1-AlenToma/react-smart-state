import React, { useRef, useState, useEffect } from 'react';
import buildState, { valid, PrimitiveValue, PrimitiveObject } from 'react-smart-state';
import StateItem, { B } from "../testItems/StateItem";
const display = (item: any, seen = new WeakSet(), indent = 0, k?: string): string => {
  if (!valid(item, true))
    return item;
  if (k == "selfRef")
    return "";

  if (item === null || typeof item !== "object") {
    return String(item);
  }

  if (seen.has(item)) {
    return "[Circular]";
  }

  seen.add(item);

  const pad = "  ".repeat(indent);
  let str = "";

  const allKeys = new Set<string | symbol>();

  // Get all own and inherited enumerable keys
  let current = item;

  while (current && current !== Object.prototype && !Array.isArray(item)) {
    for (const key of Reflect.ownKeys(current)) {
      if (typeof key === "string" || typeof key === "symbol") {
        allKeys.add(key);
      }
    }
    current = Object.getPrototypeOf(current);
  }

  for (const key of allKeys) {
    if (typeof key === "symbol" || key == "selfRef") continue; // skip symbol keys for readability

    let value;
    try {
      value = item[key];
    } catch {
      value = "[unreachable]";
    }

    if (typeof value === "function")
      return str.trim();

    if (typeof value === "object" && value !== null) {
      if (Array.isArray(value))
        str += `\n${pad}${key}:[\n${value.map(x => display(x, seen, indent + 1)).join("\n")}\n]`;
      else
        str += `${pad}${key}:${display(value, seen, indent + 1, key)} `;
    } else {
      str += `${pad}${key}:${value} `;
    }
  }

  return str.trim();
};




interface TodoItem {
  id: number;
  text: string;
  done: boolean;
}

interface TestState {
  count: number;
  nested: {
    user: { name: string } | null;
    theme: "light" | "dark";
  };
  todos: TodoItem[];
  initCount: number;
}

// Global store to verify selective re-renders and cross-component syncing
const globalStore = buildState<{
  globalCount: number;
  unrelatedField: string;
}>({
  globalCount: 0,
  unrelatedField: "initial",
}).globalBuild();

/**
 * Child component to verify that globalStore.useHook("unrelatedField")
 * does NOT re-render when `globalStore.globalCount` mutates.
 */
 const IsolatedGlobalSubscriber = React.memo(function IsolatedGlobalSubscriber() {
  const renderCount = React.useRef(0);
  renderCount.current += 1;

  globalStore.useHook("unrelatedField");

  return (
    <div style={{ padding: 8, border: "1px solid #ccc", marginTop: 8 }}>
      <strong>Isolated Global Subscriber</strong>
      <div>Unrelated Field: {globalStore.unrelatedField}</div>
      <div>
        Render Count: <span>{renderCount.current}</span>{" "}
        <small>(Should stay 1 or 2 in StrictMode when globalCount changes)</small>
      </div>
    </div>
  );
})

/**
 * Main test suite for a single local store instance
 */
function StoreTestBench({ label }: { label: string }) {
  const renderCount = useRef(0);
  renderCount.current += 1;

  const [logs, setLogs] = useState<string[]>([]);
  const log = (msg: string) =>
    setLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev]);

  const state = buildState<TestState>({
    count: 0,
    nested: {
      user: { name: "Alex" },
      theme: "light",
    },
    todos: [{ id: 1, text: "Test StrictMode", done: false }],
    initCount: 0,
  })
    .localBind("nested.theme")
    .onInit(async (s) => {
      // Should only increment ONCE per store initialization, even in StrictMode
      s.initCount += 1;
      log(`onStateInit fired (initCount = ${s.initCount})`);
    })
    .build();

  // Test useComputed caching & dependency tracking
  const doubleCount = state.useComputed((s) => s.count * 2, "count");

  // 1. Test basic mutation & useComputed
  const testBasicMutation = () => {
    state.count += 1;
    log(`Incremented count -> ${state.count} (computed: ${state.count * 2})`);
  };

  // 2. Test batch() with multiple mutations and async work
  const testBatch = async () => {
    const rendersBefore = renderCount.current;
    await state.batch(async () => {
      state.count += 1;
      await new Promise((r) => setTimeout(r, 50));
      state.count += 1;
      state.todos.push({ id: Date.now(), text: "Batched Todo", done: true });
    });
    log(
      `Batch complete. Renders before: ${rendersBefore}, after: ${renderCount.current}`
    );
  };

  // 3. Test null nested object safety during bind/unbind
  const testNullNestedSafety = () => {
    try {
      state.nested.user = null;
      state.useBind("nested.user.name" as any);
      state.unbind("nested.user.name" as any);
      state.nested.user = { name: "Recovered" };
      log("Null nested path bind/unbind succeeded without TypeError");
    } catch (err: any) {
      log(`FAILED Null nested path: ${err.message}`);
    }
  };

  // 4. Test localBind & unbind property descriptor restoration
  const testLocalBindAndUnbind = () => {
    const keysBefore = Object.keys(state.nested).join(",");
    state.nested.theme = state.nested.theme === "light" ? "dark" : "light";
    state.unbind("nested.theme");
    const keysAfter = Object.keys(state.nested).join(",");
    log(
      `Theme toggled to ${state.nested.theme}. Key order preserved: ${keysBefore === keysAfter
      } (${keysAfter})`
    );
  };

  // 5. Test resetState() crash & re-initialization
  const testResetState = () => {
    try {
      state.resetState();
      log("resetState() executed without crashing");
    } catch (err: any) {
      log(`FAILED resetState(): ${err.message}`);
    }
  };

  // 6. Test isMounted & listener leak check
  const testDiagnostics = () => {
    const events = (state as any).getEvent?.();
    const activeListeners = events?.events?.size ?? "N/A";
    log(
      `isMounted: ${state.isMounted} | Active listeners: ${activeListeners} | Total renders: ${renderCount.current}`
    );
  };

  return (
    <div style={{ border: "2px solid #333", padding: 16, borderRadius: 8, flex: 1 }}>
      <h3>{label}</h3>
      <p>
        <strong>Count:</strong> {state.count} | <strong>Computed (2x):</strong>{" "}
        {doubleCount} | <strong>Theme (localBind):</strong> {state.nested.theme}
      </p>
      <p>
        <strong>onStateInit runs:</strong> {state.initCount}{" "}
        <small>(Expected: 1)</small> | <strong>isMounted:</strong>{" "}
        {String(state.isMounted)}
      </p>
      <p>
        <strong>Todos:</strong> {state.todos.length} |{" "}
        <strong>Component Renders:</strong> {renderCount.current}
      </p>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <button onClick={testBasicMutation}>1. Increment Count</button>
        <button onClick={testBatch}>2. Async Batch (+2)</button>
        <button onClick={testNullNestedSafety}>3. Null Path Bind/Unbind</button>
        <button onClick={testLocalBindAndUnbind}>4. Toggle Theme & Unbind</button>
        <button onClick={testResetState}>5. Reset State</button>
        <button onClick={testDiagnostics}>6. Check Leaks & isMounted</button>
        <button onClick={() => (globalStore.globalCount += 1)}>
          7. Mutate Global Count ({globalStore.globalCount})
        </button>
      </div>

      <IsolatedGlobalSubscriber />

      <div
        style={{
          marginTop: 12,
          background: "#111",
          color: "#0f0",
          padding: 8,
          fontFamily: "monospace",
          fontSize: 12,
          maxHeight: 160,
          overflowY: "auto",
        }}
      >
        {logs.length === 0 ? "Click buttons above to run checks..." : null}
        {logs.map((entry, idx) => (
          <div key={idx}>{entry}</div>
        ))}
      </div>
    </div>
  );
}

/**
 * Root wrapper running everything inside React.StrictMode
 * + Unmount test to verify cleanup and `isMounted === false`
 */
export default function SmartStateTestHarness() {
  const [showSecondInstance, setShowSecondInstance] = useState(true);
  const leakedRef = useRef<any>(null);

  return (
    <React.StrictMode>
      <div style={{ padding: 20, fontFamily: "sans-serif" }}>
        <h2>react-smart-state StrictMode & Edge-Case Harness</h2>

        <div style={{ marginBottom: 16 }}>
          <button onClick={() => setShowSecondInstance((s) => !s)}>
            {showSecondInstance
              ? "Unmount Instance B (Test Cleanup)"
              : "Remount Instance B"}
          </button>
        </div>

        <div style={{ display: "flex", gap: 16 }}>
          <StoreTestBench label="Instance A" />
          {showSecondInstance && <StoreTestBench label="Instance B" />}
        </div>
      </div>
    </React.StrictMode>
  );
}


