import { localStore } from './localStore';
import { mysqlStore } from './mysqlStore';

export function isMySqlConfigured(): boolean {
  return Boolean(
    (process.env.DB_HOST && process.env.DB_NAME) ||
      (process.env.MYSQL_HOST && process.env.MYSQL_DATABASE)
  );
}

export function getActiveStore(): any {
  return isMySqlConfigured() ? mysqlStore : localStore;
}

export const activeStore: any = new Proxy(
  {},
  {
    get(_target, prop) {
      const store = getActiveStore();
      const val = store[prop];
      return typeof val === 'function' ? val.bind(store) : val;
    },
  }
);
