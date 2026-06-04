const sql = require('mssql');
require('dotenv').config();

const config = {
    server: 'LAPTOP-351ASENR',
    port: 1433,
    database: 'ServiceNetDB',
    user: 'node_user',
    password: 'NodePass123',
    options: {
        trustServerCertificate: true,
        encrypt: false
    }
};

let pool = null;

async function getConnection() {
    try {
        if (pool) {
            return pool;
        }
        pool = await sql.connect(config);
        console.log('✅ Connected to SQL Server');
        return pool;
    } catch (err) {
        console.error('❌ Database connection failed:', err);
        throw err;
    }
}

module.exports = { getConnection, sql };