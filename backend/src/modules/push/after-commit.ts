import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  DataSource,
  type EntityManager,
  type EntitySubscriberInterface,
  type QueryRunner,
  type TransactionCommitEvent,
  type TransactionRollbackEvent,
} from 'typeorm';

type Task = () => Promise<unknown>;

/**
 * v1.26: runs side effects that cannot be rolled back (a push to a phone) only after the
 * caller's transaction has committed. Meeting notices are written inside the meeting's
 * transaction (MeetingNotifierService); a rolled-back change must not reach any phone.
 *
 * - `manager` without an open transaction → the task starts right away (next tick).
 * - inside a transaction → queued on its QueryRunner; run after the outermost COMMIT, dropped
 *   on ROLLBACK. (The code uses no nested transactions / savepoints.)
 * - tasks run in the background: their errors are logged, never thrown to the caller.
 */
@Injectable()
export class AfterCommit implements EntitySubscriberInterface, OnModuleInit {
  private readonly logger = new Logger(AfterCommit.name);
  private readonly pending = new WeakMap<QueryRunner, Task[]>();

  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    // TypeORM's broadcaster reads this list on every commit / rollback.
    if (!this.dataSource.subscribers.includes(this)) {
      this.dataSource.subscribers.push(this);
    }
  }

  run(manager: EntityManager, task: Task): void {
    const runner = manager.queryRunner;
    if (!runner || !runner.isTransactionActive) {
      this.start(task);
      return;
    }
    const list = this.pending.get(runner);
    if (list) list.push(task);
    else this.pending.set(runner, [task]);
  }

  afterTransactionCommit(event: TransactionCommitEvent): void {
    const runner = event.queryRunner;
    if (runner.isTransactionActive) return; // an inner savepoint; wait for the real COMMIT
    const tasks = this.pending.get(runner);
    this.pending.delete(runner);
    tasks?.forEach((t) => this.start(t));
  }

  afterTransactionRollback(event: TransactionRollbackEvent): void {
    if (event.queryRunner.isTransactionActive) return;
    this.pending.delete(event.queryRunner);
  }

  private start(task: Task): void {
    setImmediate(() => {
      task().catch((err: unknown) => {
        this.logger.warn(
          `Background task failed: ${err instanceof Error ? err.message : String(err)}`.slice(
            0,
            200,
          ),
        );
      });
    });
  }
}
