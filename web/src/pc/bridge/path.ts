const home = async () => '/browser';

export const appDataDir = home;
export const appLocalDataDir = home;
export const appLogDir = home;
export const join = async (...parts: string[]): Promise<string> => parts.join('/').replace(/\/+/g, '/');
export const dirname = async (path: string): Promise<string> => path.replace(/[\\/][^\\/]*$/, '');
export const basename = async (path: string): Promise<string> => path.split(/[\\/]/).pop() ?? '';
export const extname = async (path: string): Promise<string> => /\.([^.\\/]+)$/.exec(path)?.[1] ?? '';
