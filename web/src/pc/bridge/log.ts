const none = async (_message?: string): Promise<void> => {};

export const attachConsole = async (): Promise<() => void> => () => {};
export const trace = none;
export const debug = none;
export const info = none;
export const warn = none;
export const error = none;
