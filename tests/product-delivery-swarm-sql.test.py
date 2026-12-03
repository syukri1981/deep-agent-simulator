"""Run with python3 tests/product-delivery-swarm-sql.test.py; uses stdlib SQLite."""
from pathlib import Path
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]
SQL = (ROOT / 'scripts/sql/product-delivery-swarm.sql').read_text()


def database():
    db = sqlite3.connect(':memory:')
    for migration in sorted((ROOT / 'drizzle').glob('*/migration.sql')):
        db.executescript(migration.read_text())
    return db


class SwarmSQLTest(unittest.TestCase):
    def test_repeatable_and_preserves_other_data(self):
        db = database()
        db.executescript(SQL)
        ids = db.execute('SELECT id, name FROM agents ORDER BY name').fetchall()
        db.execute("UPDATE agents SET accent='#123456' WHERE name='KIRIN Delivery CTO'")
        db.execute("INSERT INTO skills(name) VALUES ('Unrelated')")
        db.execute("INSERT INTO agent_skills SELECT a.id,s.id FROM agents a, skills s WHERE a.name='KIRIN Delivery CTO' AND s.name='Unrelated'")
        db.commit()
        before = db.execute('SELECT id, created_at, updated_at FROM context_documents ORDER BY id').fetchall()
        db.executescript(SQL)
        self.assertEqual(ids, db.execute('SELECT id, name FROM agents ORDER BY name').fetchall())
        self.assertEqual(before, db.execute('SELECT id, created_at, updated_at FROM context_documents ORDER BY id').fetchall())
        self.assertEqual(db.execute('SELECT count(*) FROM agent_skills').fetchone()[0], 17)
        self.assertEqual(db.execute("SELECT accent FROM agents WHERE name='KIRIN Delivery CTO'").fetchone()[0], '#123456')
        self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
        self.assertEqual(db.execute("SELECT count(*) FROM context_documents WHERE audience='manager'").fetchone()[0], 2)

    def test_collision_aborts_and_rolls_back(self):
        db = database()
        db.execute("INSERT INTO agents(name,title,tier,room,persona) VALUES ('KIRIN Delivery CTO','Existing','c_level','csuite','unmanaged')")
        db.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            db.executescript(SQL)
        db.rollback()
        self.assertEqual(db.execute('SELECT count(*) FROM agents').fetchone()[0], 1)
        self.assertEqual(db.execute('SELECT count(*) FROM skills').fetchone()[0], 0)
        self.assertEqual(db.execute('SELECT count(*) FROM context_documents').fetchone()[0], 0)

    def test_duplicate_context_rejected(self):
        db = database()
        db.executescript(SQL)
        db.execute("INSERT INTO context_documents(title,author_name) VALUES ('KIRIN Delivery Swarm — Coordination and Guardrails','KIRIN Delivery Swarm SQL')")
        db.commit()
        with self.assertRaises(sqlite3.IntegrityError):
            db.executescript(SQL)
        db.rollback()
        self.assertEqual(db.execute('SELECT count(*) FROM context_documents').fetchone()[0], 3)


if __name__ == '__main__':
    unittest.main()
