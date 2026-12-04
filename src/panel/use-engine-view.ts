import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChromeLike, MessageListener } from '../chrome/chrome-like';
import { isViewBroadcast, type EngineView, type PanelCommand, type SequencedView } from '../engine/protocol';

export type PanelState =
  | { kind: 'connecting' }
  /** The active tab isn't a Platform tab ChatTidy can reach. */
  | { kind: 'noPlatformTab' }
  /** A Platform tab, but its content script isn't running (opened before install). */
  | { kind: 'reloadTab' }
  | { kind: 'engine'; view: EngineView };

/** Sends a command to the engine; its answer (the new view) is applied. */
export type SendCommand = (command: PanelCommand) => void;

export interface EngineConnection {
  state: PanelState;
  send: SendCommand;
}

/** Connects to the engine in the active tab, asks it to load, and follows its views. */
export function useEngineView(chrome: ChromeLike): EngineConnection {
  const [state, setState] = useState<PanelState>({ kind: 'connecting' });
  const sendRef = useRef<SendCommand>(() => {});

  useEffect(() => {
    let tabId: number | null = null;
    let latest = 0;
    let disposed = false;
    const accept = ({ seq, view }: SequencedView) => {
      if (disposed || seq < latest) return;
      latest = seq;
      setState({ kind: 'engine', view });
    };
    sendRef.current = (command) => {
      if (tabId === null) return;
      chrome.tabs.sendMessage(tabId, command).then(
        (answer) => accept(answer as SequencedView),
        () => {}, // the tab went away; the next open shows why
      );
    };
    const listener: MessageListener = (message, sender) => {
      if (isViewBroadcast(message) && tabId !== null && sender.tab?.id === tabId) accept(message);
    };
    chrome.runtime.onMessage.addListener(listener);

    void (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (disposed) return;
      if (tab?.id === undefined) return setState({ kind: 'noPlatformTab' });
      tabId = tab.id;
      try {
        const command: PanelCommand = { type: 'chattidy/load' };
        accept((await chrome.tabs.sendMessage(tab.id, command)) as SequencedView);
      } catch {
        // Without the `tabs` permission a URL is visible only on Platform hosts.
        if (!disposed) setState({ kind: tab.url ? 'reloadTab' : 'noPlatformTab' });
      }
    })();

    return () => {
      disposed = true;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [chrome]);

  const send = useCallback<SendCommand>((command) => sendRef.current(command), []);
  return { state, send };
}
