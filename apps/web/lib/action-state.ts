/** Result of a form Server Action, rendered by <ActionForm>. Safe to import from client code. */
export interface ActionState {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: { path: string; message: string }[];
  /** Arbitrary payload for the form (e.g. a one-time invitation link). */
  value?: string;
}

export type FormAction = (state: ActionState | undefined, form: FormData) => Promise<ActionState>;
