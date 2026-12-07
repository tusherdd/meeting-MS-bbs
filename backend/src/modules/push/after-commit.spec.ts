import type {
  DataSource,
  EntityManager,
  QueryRunner,
  TransactionCommitEvent,
  TransactionRollbackEvent,
} from 'typeorm';
import { AfterCommit } from './after-commit';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const dataSource = { subscribers: [] as unknown[] };
  const afterCommit = new AfterCommit(dataSource as unknown as DataSource);
  afterCommit.onModuleInit();
  // Mutable stand-in for QueryRunner.isTransactionActive (read-only in the type).
  const runner = { isTransactionActive: true };
  const inTx = { queryRunner: runner as QueryRunner } as EntityManager;
  const event = {
    queryRunner: runner as QueryRunner,
  } as TransactionCommitEvent & TransactionRollbackEvent;
  return { dataSource, afterCommit, runner, inTx, event };
}

describe('AfterCommit (v1.26)', () => {
  it('registers itself once as a TypeORM subscriber', () => {
    const { dataSource, afterCommit } = setup();
    afterCommit.onModuleInit();
    expect(dataSource.subscribers).toEqual([afterCommit]);
  });

  it('no transaction → runs right away (in the background)', async () => {
    const { afterCommit } = setup();
    const task = jest.fn().mockResolvedValue(undefined);
    afterCommit.run({} as EntityManager, task);
    expect(task).not.toHaveBeenCalled(); // never inside the caller's call
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('inside a transaction → waits for COMMIT', async () => {
    const { afterCommit, runner, inTx, event } = setup();
    const task = jest.fn().mockResolvedValue(undefined);
    afterCommit.run(inTx, task);
    await flush();
    expect(task).not.toHaveBeenCalled();
    runner.isTransactionActive = false;
    afterCommit.afterTransactionCommit(event);
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('ROLLBACK → the task is dropped', async () => {
    const { afterCommit, runner, inTx, event } = setup();
    const task = jest.fn().mockResolvedValue(undefined);
    afterCommit.run(inTx, task);
    runner.isTransactionActive = false;
    afterCommit.afterTransactionRollback(event);
    afterCommit.afterTransactionCommit(event); // a later commit on the same runner
    await flush();
    expect(task).not.toHaveBeenCalled();
  });

  it('a failing task is logged, never thrown', async () => {
    const { afterCommit } = setup();
    afterCommit.run({} as EntityManager, () =>
      Promise.reject(new Error('boom')),
    );
    await flush();
    await flush();
  });
});
