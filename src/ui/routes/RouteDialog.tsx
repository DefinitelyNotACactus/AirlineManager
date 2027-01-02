import {
  createRenderEffect,
  createUniqueId,
  onMount,
  Show,
  type JSX,
  type ParentProps,
} from 'solid-js';
import { Portal } from 'solid-js/web';
import { StatusBanner } from '@/ui/StatusBanner';

interface ConfirmationProps {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

interface RouteDialogProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly confirmation?: ConfirmationProps | undefined;
  readonly error?: string | null;
  readonly warning?: string | null;
}

const FOCUSABLE_CONTROLS = 'button, input, select, textarea, a[href], summary, [tabindex]';

function trapTab(event: KeyboardEvent, dialog: HTMLElement): void {
  if (event.key !== 'Tab' || event.defaultPrevented) {
    return;
  }
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_CONTROLS)).filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(':disabled') &&
      control.closest('[hidden], [inert]') === null &&
      (typeof control.checkVisibility !== 'function' ||
        control.checkVisibility({ visibilityProperty: true })),
  );
  const first = controls[0];
  const last = controls.at(-1);
  const focused = dialog.ownerDocument.activeElement;
  if (event.shiftKey ? focused === first : focused === last) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

function RouteConfirmation(props: ConfirmationProps): JSX.Element {
  const titleId = createUniqueId();
  const messageId = createUniqueId();
  let cancelButton: HTMLButtonElement | undefined;

  onMount(() => cancelButton?.focus());

  return (
    <div class="fixed inset-0 z-40 grid place-items-center bg-slate-950/70 p-3 sm:p-6">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onKeyDown={(event) => {
          trapTab(event, event.currentTarget);
        }}
        class="max-h-full w-full max-w-md overflow-auto rounded-xl border border-slate-700 bg-slate-950 p-4 text-slate-100 shadow-2xl"
      >
        <h2 id={titleId} class="font-semibold text-white">
          {props.title}
        </h2>
        <p id={messageId} class="mt-2 text-sm text-slate-300">
          {props.message}
        </p>
        <div class="mt-4 flex justify-end gap-2">
          <button
            ref={cancelButton}
            type="button"
            onClick={() => {
              props.onCancel();
            }}
            class="cursor-pointer rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              props.onConfirm();
            }}
            class="cursor-pointer rounded-lg bg-amber-300 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            {props.confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

export function RouteDialog(props: ParentProps<RouteDialogProps>): JSX.Element {
  const titleId = createUniqueId();
  let closeButton: HTMLButtonElement | undefined;

  onMount(() => closeButton?.focus());

  return (
    <Portal>
      <div class="fixed inset-0 z-30 grid place-items-center bg-slate-950/70 p-3 sm:p-6">
        <section
          role="dialog"
          aria-modal={props.confirmation === undefined}
          aria-labelledby={titleId}
          ref={(dialog) => {
            createRenderEffect(() => {
              dialog.toggleAttribute('inert', props.confirmation !== undefined);
            });
          }}
          onKeyDown={(event) => {
            trapTab(event, event.currentTarget);
          }}
          class="grid h-full max-h-[38rem] w-full max-w-5xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border border-slate-700 bg-slate-950 text-slate-100 shadow-2xl"
        >
          <header class="min-w-0 border-b border-slate-800">
            <div class="flex items-center justify-between gap-3 px-4 py-3">
              <h2 id={titleId} class="text-base font-semibold text-white">
                {props.title}
              </h2>
              <button
                ref={closeButton}
                type="button"
                onClick={() => {
                  props.onClose();
                }}
                class="shrink-0 cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
              >
                Close
              </button>
            </div>
            <Show when={props.error || props.warning}>
              <div class="grid gap-2 px-4 pb-3">
                <Show when={props.error}>
                  {(message) => <StatusBanner tone="error" message={message()} />}
                </Show>
                <Show when={props.warning}>
                  {(message) => <StatusBanner tone="warning" message={message()} />}
                </Show>
              </div>
            </Show>
          </header>
          <div class="hud-scrollbar min-w-0 overflow-auto overscroll-contain px-4 py-3">
            {props.children}
          </div>
        </section>
      </div>
      <Show when={props.confirmation}>
        {(confirmation) => (
          <RouteConfirmation
            title={confirmation().title}
            message={confirmation().message}
            confirmLabel={confirmation().confirmLabel}
            onConfirm={confirmation().onConfirm}
            onCancel={confirmation().onCancel}
          />
        )}
      </Show>
    </Portal>
  );
}
