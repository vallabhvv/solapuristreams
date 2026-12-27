export const relaunch = async (): Promise<void> => location.reload();
export const exit = async (_code?: number): Promise<void> => window.close();
