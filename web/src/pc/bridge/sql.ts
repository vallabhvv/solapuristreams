import { dbCall } from './core';

export default class Database {
  private constructor(readonly path: string) {}

  static async load(path: string): Promise<Database> {
    return new Database(path.replace(/^sqlite:/, '').replace(/\.db$/, ''));
  }

  select<T = any>(sql: string, values: unknown[] = []): Promise<T> {
    return dbCall<T>('sql_select', { db: this.path, sql, values });
  }

  execute(sql: string, values: unknown[] = []): Promise<{ rowsAffected: number; lastInsertId: number }> {
    return dbCall('sql_execute', { db: this.path, sql, values });
  }

  async close(): Promise<boolean> {
    return true;
  }
}
