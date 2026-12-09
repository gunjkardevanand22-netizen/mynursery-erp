import assert from 'node:assert/strict';
import test from 'node:test';

if (process.env.MYSQL_CODE_SEQUENCE_TEST === '1') {
  test('concurrent MySQL document-code reservations remain unique', async () => {
    const database = process.env.DB_DATABASE ?? '';
    const host = process.env.DB_HOST ?? '';
    const port = Number(process.env.DB_PORT);
    if (!/^my_nursery_qa_[A-Za-z0-9_]+$/.test(database) ||
      !['127.0.0.1', 'localhost'].includes(host) ||
      !Number.isInteger(port) ||
      port === 3306 ||
      process.env.DB_SSL !== 'true') {
      throw new Error('Document-code integration tests require a loopback MySQL QA database with TLS.');
    }

    const { closeDb, getDb, nextCode, runInTransaction } = await import('./db.ts');
    const table = `code_sequence_test_${process.pid}_${Date.now()}`;
    const db = getDb();
    let tableCreated = false;
    try {
      await db.exec(`
        CREATE TABLE \`${table}\` (
          nursery_id INT NOT NULL,
          document_code VARCHAR(64) NOT NULL,
          PRIMARY KEY (nursery_id, document_code)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);
      tableCreated = true;
      await db.prepare(`INSERT INTO \`${table}\` (nursery_id, document_code) VALUES (1, ?), (1, ?)`)
        .run('TST-0001', 'TST-0002');

      const codes = await Promise.all(Array.from({ length: 20 }, () =>
        runInTransaction(async (transaction) => {
          const code = await nextCode('TST', table, 'document_code', 1);
          await transaction.prepare(`INSERT INTO \`${table}\` (nursery_id, document_code) VALUES (?, ?)`)
            .run(1, code);
          return code;
        })
      ));

      assert.equal(new Set(codes).size, 20);
      assert.deepEqual(
        [...codes].sort((left, right) => Number(left.slice(4)) - Number(right.slice(4))),
        Array.from({ length: 20 }, (_, index) => `TST-${String(index + 3).padStart(4, '0')}`)
      );
      const rows = await db.prepare(`SELECT document_code FROM \`${table}\` WHERE nursery_id = ?`)
        .all<{ document_code: string }>(1);
      assert.equal(rows.length, 22);
    } finally {
      if (tableCreated) {
        await db.prepare(
          'DELETE FROM code_sequences WHERE scope_id = ? AND table_name = ? AND prefix = ?'
        ).run(1, table, 'TST');
        await db.exec(`DROP TABLE IF EXISTS \`${table}\``);
      }
      await closeDb();
    }
  });
}
