// The Windows app's settings file (.settings.dat), kept in the browser.
const PREFIX = 'solapuri.pc.';

export class Store {
  private constructor(private readonly path: string) {}

  static async load(path: string): Promise<Store> {
    return new Store(path);
  }

  async get<T>(key: string): Promise<T | undefined> {
    const raw = localStorage.getItem(`${PREFIX}${this.path}.${key}`);
    return raw === null ? undefined : (JSON.parse(raw) as T);
  }

  async set(key: string, value: unknown): Promise<void> {
    localStorage.setItem(`${PREFIX}${this.path}.${key}`, JSON.stringify(value));
  }

  async save(): Promise<void> {}
}
