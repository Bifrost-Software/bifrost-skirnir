// What the chat's model, setting and access pickers offer, and what they start on.
// No VS Code imports, so it can be run and tested with plain Node.
import {
  ACCESS,
  MODES,
  Model,
  ModelSelection,
  OptionDescriptor,
  optionList,
  optionValues,
  ShellProject,
  ShellThread,
} from './live';

/** Where the model and access last used to start a thread in a folder are kept. */
export const CHOICE_KEY = 'chatChoice';

/** The model and access last used to start a thread. */
export type Choice = ModelSelection & { readonly access: string; readonly mode?: string };

interface ModelChoice {
  readonly value: string;
  readonly label: string;
  readonly group: string;
  readonly canPlan: boolean;
  readonly settings: readonly OptionDescriptor[];
}

export interface Picker {
  readonly models: readonly ModelChoice[];
  readonly model: string | undefined;
  readonly values: Readonly<Record<string, string | boolean>>;
  readonly access: typeof ACCESS;
  readonly chosenAccess: string | undefined;
  readonly modes: typeof MODES;
  readonly chosenMode: string;
  readonly isLocked: boolean;
}

export function modelKey(selection: ModelSelection): string {
  return `${selection.instanceId}\n${selection.model}`;
}

/** A model as the page lists it, with the settings it offers. */
function modelChoice(model: Model): ModelChoice {
  return { value: modelKey(model), label: model.name, group: model.provider, canPlan: model.canPlan, settings: model.settings };
}

/** The selection T3 stores: the model, with any settings the page chose for it. */
export function selectionFor(model: Model, values: unknown): ModelSelection {
  const options = optionList(model.settings, values);
  return { instanceId: model.instanceId, model: model.model, ...(options.length ? { options } : {}) };
}

/** The open thread's model and access, with the other choices. */
export function threadChoices(thread: ShellThread, models: readonly Model[], isRunActive: boolean): Picker {
  const current = thread.modelSelection && modelKey(thread.modelSelection);
  const offered = models.map(modelChoice);
  // A model T3 no longer offers is still what this thread has.
  if (current && thread.modelSelection && !offered.some((m) => m.value === current)) {
    const { model, instanceId } = thread.modelSelection;
    offered.push({ value: current, label: model, group: instanceId, canPlan: false, settings: [] });
  }
  const settings = models.find((m) => modelKey(m) === current)?.settings ?? [];
  return {
    models: offered,
    model: current,
    values: optionValues(settings, thread.modelSelection?.options),
    access: ACCESS,
    chosenAccess: thread.runtimeMode,
    modes: MODES,
    chosenMode: thread.interactionMode === 'plan' ? 'plan' : 'default',
    isLocked: Boolean(thread.activeRunId) || isRunActive,
  };
}

/** What the pickers for a new thread offer, from the last choice, the project and its latest thread. */
export function newThreadChoices(
  models: readonly Model[],
  last: Choice | undefined,
  project: ShellProject | undefined,
  recent: ModelSelection | undefined
): Picker {
  const known = (selection?: ModelSelection | null): Model | undefined =>
    selection ? models.find((m) => modelKey(m) === modelKey(selection)) : undefined;
  const model =
    known(last) ?? known(project?.defaultModelSelection) ?? known(recent) ?? models.find((m) => m.isDefault) ?? models[0];
  // Settings are only carried over from a choice made for this same model.
  const chosen = [last, project?.defaultModelSelection].find((s) => s && model && modelKey(s) === modelKey(model));
  return {
    models: models.map(modelChoice),
    model: model && modelKey(model),
    values: optionValues(model?.settings ?? [], chosen?.options),
    access: ACCESS,
    chosenAccess: last?.access ?? ACCESS[0].value,
    modes: MODES,
    chosenMode: last?.mode === 'plan' ? 'plan' : 'default',
    isLocked: false,
  };
}
