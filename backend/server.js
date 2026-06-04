const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const { getConnection, sql } = require('./db');
require('dotenv').config();

const app = express();
const PORT = 5000;

// ── Multer ─────────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = './uploads';
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + file.originalname);
    }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('uploads'));

// ══════════════════════════════════════════════════════════════════════════
// BOOT-TIME: Ensure all required columns exist (idempotent migrations)
// ══════════════════════════════════════════════════════════════════════════
async function ensureSchema() {
    try {
        const pool = await getConnection();

        // SLAPolicies – add FirstResponseHours if missing
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='SLAPolicies' AND COLUMN_NAME='FirstResponseHours'
            )
            ALTER TABLE SLAPolicies ADD FirstResponseHours INT NOT NULL DEFAULT 4
        `);

        // SLAPolicies – add IsActive if missing
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='SLAPolicies' AND COLUMN_NAME='IsActive'
            )
            ALTER TABLE SLAPolicies ADD IsActive BIT NOT NULL DEFAULT 1
        `);

        // SLAPolicies – add PriorityLevel if missing
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='SLAPolicies' AND COLUMN_NAME='PriorityLevel'
            )
            ALTER TABLE SLAPolicies ADD PriorityLevel NVARCHAR(50) NULL
        `);

        // Tickets – PolicyID column
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='PolicyID'
            )
            ALTER TABLE Tickets ADD PolicyID INT NULL
        `);

        // Tickets – FirstResponseAt column
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='FirstResponseAt'
            )
            ALTER TABLE Tickets ADD FirstResponseAt DATETIME2 NULL
        `);

        // Tickets – ReopenedCount column
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='ReopenedCount'
            )
            ALTER TABLE Tickets ADD ReopenedCount INT NOT NULL DEFAULT 0
        `);

        // Tickets – CSATScore / CSATFeedback
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='CSATScore'
            )
            ALTER TABLE Tickets ADD CSATScore INT NULL
        `);
        await pool.request().query(`
            IF NOT EXISTS (
                SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='CSATFeedback'
            )
            ALTER TABLE Tickets ADD CSATFeedback NVARCHAR(MAX) NULL
        `);

        // KBArticles table
        await pool.request().query(`
            IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME='KBArticles')
            CREATE TABLE KBArticles (
                ArticleID     INT IDENTITY(1,1) PRIMARY KEY,
                Title         NVARCHAR(500) NOT NULL,
                Summary       NVARCHAR(1000) NULL,
                Content       NVARCHAR(MAX) NOT NULL,
                Category      NVARCHAR(100) NOT NULL DEFAULT 'General',
                Tags          NVARCHAR(500) NULL,
                AuthorID      INT NULL,
                IsPublished   BIT NOT NULL DEFAULT 1,
                ViewCount     INT NOT NULL DEFAULT 0,
                HelpfulCount  INT NOT NULL DEFAULT 0,
                NotHelpfulCount INT NOT NULL DEFAULT 0,
                CreatedAt     DATETIME2 NOT NULL DEFAULT GETUTCDATE(),
                UpdatedAt     DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            )
        `);

        // Seed default KB articles if empty
        const kbCount = await pool.request().query(`SELECT COUNT(*) as cnt FROM KBArticles`);
        if (kbCount.recordset[0].cnt === 0) {
            await pool.request().query(`
                INSERT INTO KBArticles (Title,Summary,Content,Category,Tags,AuthorID,IsPublished,ViewCount,HelpfulCount)
                VALUES
                ('How to Reset Your Password','Step-by-step guide to reset your account password.',
                 'Navigate to the login page and click "Forgot Password". Enter your email address and check your inbox for the reset link. The link expires in 24 hours.',
                 'Account','password,login,reset',1,1,142,38),
                ('Understanding SLA Policies','Learn about our Service Level Agreement response and resolution times.',
                 'SLA policies define expected response and resolution times. High priority: 4h resolution. Medium priority: 24h resolution. Low priority: 72h resolution. SLA status is shown on every ticket.',
                 'General','sla,policy,response time',1,1,98,45),
                ('How to Create a Support Ticket','Guide to submitting a new support request effectively.',
                 'Click the "New Ticket" button in the sidebar. Fill in: Title, Description, Priority, Category. Submit and track progress from the Tickets view.',
                 'General','ticket,create,submit',1,1,201,67),
                ('Billing & Invoice Questions','Common billing questions and how to get help with payments.',
                 'For billing issues, create a ticket with the Billing category. Include your account email and invoice number. Our billing team responds within 4 business hours.',
                 'Billing','billing,invoice,payment',1,1,76,29),
                ('Troubleshooting Login Issues','Resolve common login and authentication problems.',
                 'If you cannot login: 1) Clear browser cookies and cache. 2) Try an incognito window. 3) Ensure Caps Lock is off. 4) Reset your password if needed.',
                 'Technical','login,authentication,browser',1,1,134,52),
                ('Account Settings & Profile','How to manage your account settings and update profile information.',
                 'Access account settings from the profile icon. You can update your display name, email, notification preferences, and password.',
                 'Account','account,settings,profile',1,1,89,33)
            `);
        }

        // AutoAssignmentRules table
        await pool.request().query(`
            IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME='AutoAssignmentRules')
            CREATE TABLE AutoAssignmentRules (
                RuleID         INT IDENTITY(1,1) PRIMARY KEY,
                RuleName       NVARCHAR(200) NOT NULL,
                ConditionType  NVARCHAR(100) NOT NULL,
                ConditionValue NVARCHAR(200) NOT NULL,
                AgentID        INT NULL,
                IsActive       BIT NOT NULL DEFAULT 1,
                CreatedAt      DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            )
        `);

        // CustomFields table
        await pool.request().query(`
            IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME='CustomFields')
            CREATE TABLE CustomFields (
                FieldID   INT IDENTITY(1,1) PRIMARY KEY,
                FieldName NVARCHAR(200) NOT NULL,
                FieldType NVARCHAR(100) NOT NULL DEFAULT 'text',
                Options   NVARCHAR(MAX) NULL,
                IsActive  BIT NOT NULL DEFAULT 1,
                CreatedAt DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            )
        `);

        // TicketAuditLog table
        await pool.request().query(`
            IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME='TicketAuditLog')
            CREATE TABLE TicketAuditLog (
                LogID        INT IDENTITY(1,1) PRIMARY KEY,
                TicketID     INT NOT NULL,
                ChangedBy    NVARCHAR(200) NULL,
                FieldChanged NVARCHAR(200) NULL,
                OldValue     NVARCHAR(MAX) NULL,
                NewValue     NVARCHAR(MAX) NULL,
                CreatedAt    DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            )
        `);

        // CannedResponses table
        await pool.request().query(`
            IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME='CannedResponses')
            CREATE TABLE CannedResponses (
                ResponseID INT IDENTITY(1,1) PRIMARY KEY,
                Title      NVARCHAR(200) NOT NULL,
                Content    NVARCHAR(MAX) NOT NULL,
                Category   NVARCHAR(100) NULL,
                CreatedAt  DATETIME2 NOT NULL DEFAULT GETUTCDATE()
            )
        `);

        // Seed canned responses if empty
        const crCount = await pool.request().query(`SELECT COUNT(*) as cnt FROM CannedResponses`);
        if (crCount.recordset[0].cnt === 0) {
            await pool.request().query(`
                INSERT INTO CannedResponses (Title,Content,Category) VALUES
                ('Thank you for contacting us','Thank you for reaching out to our support team. We have received your request and will get back to you as soon as possible.','General'),
                ('Request more information','To better assist you, could you please provide more details about the issue you are experiencing?','General'),
                ('Issue resolved','Your issue has been resolved. Please let us know if you need any further assistance.','Resolution'),
                ('Escalating to specialist','We are escalating your ticket to our specialist team who will be able to better assist you with this matter.','Escalation')
            `);
        }

        // Ensure SLAPolicies has default rows
        const slaCount = await pool.request().query(`SELECT COUNT(*) as cnt FROM SLAPolicies`);
        if (slaCount.recordset[0].cnt === 0) {
            // Try to insert defaults — column names may vary, use safe approach
            try {
                await pool.request().query(`
                    INSERT INTO SLAPolicies (PriorityLevel, ResolutionHours, FirstResponseHours, IsActive)
                    VALUES ('high',4,1,1),('medium',24,4,1),('low',72,8,1)
                `);
            } catch (e) {
                console.warn('SLAPolicies seed failed (check column names):', e.message);
            }
        }

        console.log('✅ Schema ensured');
    } catch (err) {
        console.error('⚠️  Schema migration warning (non-fatal):', err.message);
    }
}

// ══════════════════════════════════════════════════════════════════════════
// HELPER: safe SLA policy lookup (handles missing columns gracefully)
// ══════════════════════════════════════════════════════════════════════════
async function getSLAPolicy(pool, priority) {
    // Try exact match first
    try {
        const r = await pool.request()
            .input('Priority', sql.NVarChar, priority)
            .query(`
                SELECT TOP 1 PolicyID,
                             ResolutionHours,
                             ISNULL(FirstResponseHours, 4) as FirstResponseHours
                FROM SLAPolicies
                WHERE LOWER(PriorityLevel) = LOWER(@Priority)
                  AND IsActive = 1
            `);
        if (r.recordset.length) return r.recordset[0];
    } catch (e) {
        console.warn('SLA policy lookup fallback:', e.message);
    }

    // Fallback hardcoded defaults
    const defaults = { high: { PolicyID: null, ResolutionHours: 4, FirstResponseHours: 1 }, medium: { PolicyID: null, ResolutionHours: 24, FirstResponseHours: 4 }, low: { PolicyID: null, ResolutionHours: 72, FirstResponseHours: 8 } };
    return defaults[priority?.toLowerCase()] || defaults.medium;
}

// ══════════════════════════════════════════════════════════════════════════
// TEST
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/test', (req, res) => res.json({ message: 'ServiceNet API is running!' }));

// ══════════════════════════════════════════════════════════════════════════
// USERS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/users', async (req, res) => {
    const { role } = req.query;
    try {
        const pool = await getConnection();
        const request = pool.request();
        let query = 'SELECT UserID, FullName, Email, Role FROM Users WHERE IsActive = 1';
        if (role) {
            request.input('role', sql.NVarChar, role);
            query += ' AND Role = @role';
        }
        const result = await request.query(query);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Users error:', err);
        res.json([]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// TICKETS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/tickets', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                t.*,
                u.FullName  AS RequesterName,
                u.Email     AS RequesterEmail,
                a.FullName  AS AgentName,
                CASE
                    WHEN t.Status IN ('resolved','closed')                              THEN 'Completed'
                    WHEN t.SLAdeadline IS NOT NULL AND GETUTCDATE() > t.SLAdeadline      THEN 'Breached'
                    WHEN t.SLAdeadline IS NOT NULL
                         AND DATEDIFF(MINUTE, GETUTCDATE(), t.SLAdeadline) < 60         THEN 'At Risk'
                    WHEN t.SLAdeadline IS NOT NULL                                      THEN 'On Track'
                    ELSE 'On Track'
                END AS SLAStatus,
                CASE WHEN t.SLAdeadline IS NOT NULL
                     THEN DATEDIFF(MINUTE, GETUTCDATE(), t.SLAdeadline)
                     ELSE NULL
                END AS MinutesUntilDeadline
            FROM Tickets t
            LEFT JOIN Users u ON t.RequesterID      = u.UserID
            LEFT JOIN Users a ON t.AssignedAgentID  = a.UserID
            ORDER BY t.CreatedAt DESC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Tickets list error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tickets/trend', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                FORMAT(CreatedAt,'yyyy-MM-dd') AS Date,
                COUNT(*) AS Created,
                SUM(CASE WHEN Status='resolved' THEN 1 ELSE 0 END) AS Resolved
            FROM Tickets
            WHERE CreatedAt >= DATEADD(DAY,-30,GETUTCDATE())
            GROUP BY FORMAT(CreatedAt,'yyyy-MM-dd')
            ORDER BY Date
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Trend error:', err);
        res.json([]);
    }
});

app.get('/api/tickets/overdue', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                t.TicketID, t.TicketNumber, t.Title, t.Status, t.Priority,
                u.FullName AS AgentName,
                DATEDIFF(HOUR, t.SLAdeadline, GETUTCDATE()) AS HoursOverdue
            FROM Tickets t
            LEFT JOIN Users u ON t.AssignedAgentID = u.UserID
            WHERE t.SLAdeadline IS NOT NULL
              AND t.SLAdeadline < GETUTCDATE()
              AND t.Status NOT IN ('resolved','closed')
            ORDER BY t.SLAdeadline ASC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Overdue error:', err);
        res.json([]);
    }
});

app.get('/api/tickets/:id', async (req, res) => {
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ticket ID' });
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('id', sql.Int, ticketId)
            .query(`
                SELECT
                    t.*,
                    u.FullName  AS RequesterName,
                    u.Email     AS RequesterEmail,
                    a.FullName  AS AgentName,
                    CASE
                        WHEN t.Status IN ('resolved','closed')                              THEN 'Completed'
                        WHEN t.SLAdeadline IS NOT NULL AND GETUTCDATE() > t.SLAdeadline      THEN 'Breached'
                        WHEN t.SLAdeadline IS NOT NULL
                             AND DATEDIFF(MINUTE, GETUTCDATE(), t.SLAdeadline) < 60         THEN 'At Risk'
                        ELSE 'On Track'
                    END AS SLAStatus,
                    CASE WHEN t.SLAdeadline IS NOT NULL
                         THEN DATEDIFF(MINUTE, GETUTCDATE(), t.SLAdeadline)
                         ELSE NULL
                    END AS MinutesUntilDeadline
                FROM Tickets t
                LEFT JOIN Users u ON t.RequesterID     = u.UserID
                LEFT JOIN Users a ON t.AssignedAgentID = a.UserID
                WHERE t.TicketID = @id
            `);
        if (!result.recordset.length) return res.status(404).json({ error: 'Not found' });
        res.json(result.recordset[0]);
    } catch (err) {
        console.error('Ticket detail error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ── Create Ticket ──────────────────────────────────────────────────────────
app.post('/api/tickets', async (req, res) => {
    const { Title, Description, Priority, Category, RequesterID } = req.body;
    if (!Title || !Description) {
        return res.status(400).json({ error: 'Title and Description are required' });
    }
    const prio = (Priority || 'medium').toLowerCase();

    try {
        const pool = await getConnection();

        // Get SLA policy (safe – won't throw)
        const policy = await getSLAPolicy(pool, prio);
        const resHours = policy.ResolutionHours || 24;

        // Compute deadline
        const deadlineResult = await pool.request()
            .input('Hours', sql.Int, resHours)
            .query(`SELECT DATEADD(HOUR, @Hours, GETUTCDATE()) AS Deadline`);
        const slaDeadline = deadlineResult.recordset[0].Deadline;

        // Build INSERT (PolicyID may be null if missing from schema)
        let insertQuery;
        const insertReq = pool.request()
            .input('Title',       sql.NVarChar, Title)
            .input('Description', sql.NVarChar, Description)
            .input('Priority',    sql.NVarChar, prio)
            .input('Category',    sql.NVarChar, Category || '')
            .input('RequesterID', sql.Int,      RequesterID || 4)
            .input('SLAdeadline', sql.DateTime2, slaDeadline);

        if (policy.PolicyID) {
            insertReq.input('PolicyID', sql.Int, policy.PolicyID);
            insertQuery = `
                INSERT INTO Tickets (Title,Description,Priority,Category,RequesterID,PolicyID,SLAdeadline)
                OUTPUT INSERTED.*
                VALUES (@Title,@Description,@Priority,@Category,@RequesterID,@PolicyID,@SLAdeadline)
            `;
        } else {
            insertQuery = `
                INSERT INTO Tickets (Title,Description,Priority,Category,RequesterID,SLAdeadline)
                OUTPUT INSERTED.*
                VALUES (@Title,@Description,@Priority,@Category,@RequesterID,@SLAdeadline)
            `;
        }

        const insertResult = await insertReq.query(insertQuery);
        const newTicketId = insertResult.recordset[0].TicketID;

        // ── Intelligent Routing ────────────────────────────────────────────
        let assigned = false;

        // 1. Explicit auto-assignment rules
        try {
            const rulesResult = await pool.request()
                .query(`SELECT * FROM AutoAssignmentRules WHERE IsActive=1`);
            for (const rule of (rulesResult.recordset || [])) {
                const cv = (rule.ConditionValue || '').toLowerCase();
                const matched =
                    (rule.ConditionType === 'priority' && cv === prio) ||
                    (rule.ConditionType === 'category' && cv === (Category || '').toLowerCase());
                if (matched && rule.AgentID) {
                    await pool.request()
                        .input('TicketID', sql.Int, newTicketId)
                        .input('AgentID',  sql.Int, rule.AgentID)
                        .query(`UPDATE Tickets SET AssignedAgentID=@AgentID WHERE TicketID=@TicketID`);
                    assigned = true;
                    break;
                }
            }
        } catch (ruleErr) {
            console.warn('Auto-rule error (non-fatal):', ruleErr.message);
        }

        // 2. Workload-based routing
        if (!assigned) {
            try {
                const wlResult = await pool.request().query(`
                    SELECT
                        u.UserID, u.FullName,
                        COUNT(t.TicketID) AS ActiveTickets,
                        ISNULL(SUM(
                            CASE WHEN t.Priority='high'   AND t.Status NOT IN ('resolved','closed') THEN 3
                                 WHEN t.Priority='medium' AND t.Status NOT IN ('resolved','closed') THEN 2
                                 WHEN t.Priority='low'    AND t.Status NOT IN ('resolved','closed') THEN 1
                                 ELSE 0 END
                        ),0) AS WorkloadScore
                    FROM Users u
                    LEFT JOIN Tickets t ON u.UserID = t.AssignedAgentID
                    WHERE u.Role IN ('admin','agent') AND u.IsActive = 1
                    GROUP BY u.UserID, u.FullName
                    ORDER BY WorkloadScore ASC, ActiveTickets ASC
                `);
                if ((wlResult.recordset || []).length > 0) {
                    const bestAgent = wlResult.recordset[0];
                    await pool.request()
                        .input('TicketID', sql.Int, newTicketId)
                        .input('AgentID',  sql.Int, bestAgent.UserID)
                        .query(`UPDATE Tickets SET AssignedAgentID=@AgentID WHERE TicketID=@TicketID`);

                    // Log routing decision as internal comment
                    try {
                        await pool.request()
                            .input('TicketID',    sql.Int,      newTicketId)
                            .input('UserID',      sql.Int,      1)
                            .input('CommentText', sql.NVarChar, `[AUTO-ROUTED] Assigned to ${bestAgent.FullName} via intelligent routing (score: ${bestAgent.WorkloadScore}, active: ${bestAgent.ActiveTickets})`)
                            .input('IsInternal',  sql.Bit,      1)
                            .query(`INSERT INTO TicketComments (TicketID,UserID,CommentText,IsInternal) VALUES (@TicketID,@UserID,@CommentText,@IsInternal)`);
                    } catch (_) { /* non-fatal */ }
                }
            } catch (routingErr) {
                console.warn('Intelligent routing error (non-fatal):', routingErr.message);
            }
        }

        res.status(201).json(insertResult.recordset[0]);
    } catch (err) {
        console.error('Create ticket error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/tickets/:id/status', async (req, res) => {
    const { Status } = req.body;
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        const resolvedClause = Status === 'resolved' ? ', ResolvedAt=GETUTCDATE()' : '';
        await pool.request()
            .input('TicketID', sql.Int,      ticketId)
            .input('Status',   sql.NVarChar, Status)
            .query(`UPDATE Tickets SET Status=@Status, UpdatedAt=GETUTCDATE()${resolvedClause} WHERE TicketID=@TicketID`);
        res.json({ message: 'Status updated' });
    } catch (err) {
        console.error('Status update error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/tickets/:id/assign', async (req, res) => {
    const { AgentID } = req.body;
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .input('AgentID',  sql.Int, AgentID)
            .query(`UPDATE Tickets SET AssignedAgentID=@AgentID, UpdatedAt=GETUTCDATE() WHERE TicketID=@TicketID`);
        res.json({ message: 'Assigned' });
    } catch (err) {
        console.error('Assign error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/tickets/:id/reopen', async (req, res) => {
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(`
                UPDATE Tickets
                SET Status='open',
                    ReopenedCount = ISNULL(ReopenedCount,0)+1,
                    ResolvedAt    = NULL,
                    UpdatedAt     = GETUTCDATE()
                WHERE TicketID=@TicketID
            `);
        res.json({ message: 'Reopened' });
    } catch (err) {
        console.error('Reopen error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.patch('/api/tickets/:id/escalate', async (req, res) => {
    const { Reason } = req.body;
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(`UPDATE Tickets SET Priority='high', UpdatedAt=GETUTCDATE() WHERE TicketID=@TicketID`);
        if (Reason) {
            await pool.request()
                .input('TicketID',    sql.Int,      ticketId)
                .input('UserID',      sql.Int,      4)
                .input('CommentText', sql.NVarChar, `[ESCALATED] Reason: ${Reason}`)
                .input('IsInternal',  sql.Bit,      1)
                .query(`INSERT INTO TicketComments (TicketID,UserID,CommentText,IsInternal) VALUES (@TicketID,@UserID,@CommentText,@IsInternal)`);
        }
        res.json({ message: 'Escalated' });
    } catch (err) {
        console.error('Escalate error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tickets/:id/pause-sla', async (req, res) => {
    const { Reason } = req.body;
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(`
                UPDATE Tickets
                SET SLAdeadline = CASE WHEN SLAdeadline IS NOT NULL
                                       THEN DATEADD(HOUR,24,SLAdeadline)
                                       ELSE DATEADD(HOUR,24,GETUTCDATE()) END,
                    UpdatedAt   = GETUTCDATE()
                WHERE TicketID=@TicketID
            `);
        if (Reason) {
            await pool.request()
                .input('TicketID',    sql.Int,      ticketId)
                .input('UserID',      sql.Int,      4)
                .input('CommentText', sql.NVarChar, `[SLA PAUSED] Reason: ${Reason}`)
                .input('IsInternal',  sql.Bit,      1)
                .query(`INSERT INTO TicketComments (TicketID,UserID,CommentText,IsInternal) VALUES (@TicketID,@UserID,@CommentText,@IsInternal)`);
        }
        res.json({ message: 'SLA paused' });
    } catch (err) {
        console.error('Pause SLA error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ── SLA Policies ───────────────────────────────────────────────────────────
app.get('/api/sla-policies', async (req, res) => {
    try {
        const pool = await getConnection();

        // Detect available columns first
        const colCheck = await pool.request().query(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_NAME='SLAPolicies'
        `);
        const cols = colCheck.recordset.map(r => r.COLUMN_NAME.toLowerCase());

        const hasFR      = cols.includes('firstresponsehours');
        const hasActive  = cols.includes('isactive');
        const hasPriority = cols.includes('prioritylevel');

        let selectCols = `PolicyID, ResolutionHours`;
        if (hasFR)       selectCols += `, ISNULL(FirstResponseHours,4) AS FirstResponseHours`;
        if (hasPriority) selectCols += `, PriorityLevel`;
        if (hasActive)   selectCols += `, IsActive`;

        let whereClause = hasActive ? `WHERE IsActive=1` : '';
        const result = await pool.request().query(`SELECT ${selectCols} FROM SLAPolicies ${whereClause} ORDER BY PolicyID`);

        // If still empty, return hardcoded defaults
        const data = result.recordset || [];
        if (data.length === 0) {
            return res.json([
                { PolicyID: 1, PriorityLevel: 'high',   ResolutionHours: 4,  FirstResponseHours: 1,  IsActive: 1 },
                { PolicyID: 2, PriorityLevel: 'medium', ResolutionHours: 24, FirstResponseHours: 4,  IsActive: 1 },
                { PolicyID: 3, PriorityLevel: 'low',    ResolutionHours: 72, FirstResponseHours: 8,  IsActive: 1 },
            ]);
        }
        res.json(data);
    } catch (err) {
        console.error('SLA policies error:', err);
        // Always return valid data so the UI doesn't break
        res.json([
            { PolicyID: 1, PriorityLevel: 'high',   ResolutionHours: 4,  FirstResponseHours: 1 },
            { PolicyID: 2, PriorityLevel: 'medium', ResolutionHours: 24, FirstResponseHours: 4 },
            { PolicyID: 3, PriorityLevel: 'low',    ResolutionHours: 72, FirstResponseHours: 8 },
        ]);
    }
});

app.put('/api/sla-policies/:id', async (req, res) => {
    const { ResolutionHours, FirstResponseHours } = req.body;
    const policyId = parseInt(req.params.id);
    if (isNaN(policyId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();

        // Check if FirstResponseHours column exists
        const colCheck = await pool.request().query(`
            SELECT COUNT(*) AS cnt
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_NAME='SLAPolicies' AND COLUMN_NAME='FirstResponseHours'
        `);
        const hasFR = colCheck.recordset[0].cnt > 0;

        if (hasFR) {
            await pool.request()
                .input('PolicyID',           sql.Int, policyId)
                .input('ResolutionHours',    sql.Int, ResolutionHours)
                .input('FirstResponseHours', sql.Int, FirstResponseHours || 4)
                .query(`UPDATE SLAPolicies SET ResolutionHours=@ResolutionHours, FirstResponseHours=@FirstResponseHours WHERE PolicyID=@PolicyID`);
        } else {
            await pool.request()
                .input('PolicyID',        sql.Int, policyId)
                .input('ResolutionHours', sql.Int, ResolutionHours)
                .query(`UPDATE SLAPolicies SET ResolutionHours=@ResolutionHours WHERE PolicyID=@PolicyID`);
        }
        res.json({ message: 'SLA policy updated' });
    } catch (err) {
        console.error('SLA update error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ── Ticket SLA Details ─────────────────────────────────────────────────────
app.get('/api/tickets/:id/sla', async (req, res) => {
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();

        // Detect SLAPolicies columns
        const colCheck = await pool.request().query(`
            SELECT COLUMN_NAME
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_NAME='SLAPolicies'
        `);
        const cols = colCheck.recordset.map(r => r.COLUMN_NAME.toLowerCase());
        const hasFR      = cols.includes('firstresponsehours');
        const hasPriority = cols.includes('prioritylevel');

        const spSelect = [
            `sp.ResolutionHours`,
            hasFR       ? `ISNULL(sp.FirstResponseHours,4) AS FirstResponseHours` : `4 AS FirstResponseHours`,
            hasPriority ? `sp.PriorityLevel` : `'unknown' AS PriorityLevel`,
        ].join(',\n');

        // Check if Tickets.PolicyID exists
        const tColCheck = await pool.request().query(`
            SELECT COUNT(*) AS cnt
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='PolicyID'
        `);
        const hasPolicyID = tColCheck.recordset[0].cnt > 0;

        const joinClause = hasPolicyID
            ? `LEFT JOIN SLAPolicies sp ON t.PolicyID = sp.PolicyID`
            : `LEFT JOIN SLAPolicies sp ON LOWER(sp.PriorityLevel) = LOWER(t.Priority) AND sp.IsActive=1`;

        // Check FirstResponseAt
        const frCheck = await pool.request().query(`
            SELECT COUNT(*) AS cnt
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_NAME='Tickets' AND COLUMN_NAME='FirstResponseAt'
        `);
        const hasFRAt = frCheck.recordset[0].cnt > 0;

        const frAtSelect = hasFRAt ? `t.FirstResponseAt,` : `NULL AS FirstResponseAt,`;
        const frMinSelect = hasFRAt
            ? `DATEDIFF(MINUTE,t.CreatedAt,ISNULL(t.FirstResponseAt,GETUTCDATE())) AS FirstResponseMinutes,`
            : `NULL AS FirstResponseMinutes,`;

        const query = `
            SELECT
                t.TicketID, t.Priority, t.Status, t.CreatedAt,
                t.SLAdeadline, t.ResolvedAt,
                ${frAtSelect}
                ${frMinSelect}
                ${spSelect},
                CASE
                    WHEN t.Status IN ('resolved','closed')                                          THEN 'Completed'
                    WHEN t.SLAdeadline IS NOT NULL AND GETUTCDATE() > t.SLAdeadline                 THEN 'Breached'
                    WHEN t.SLAdeadline IS NOT NULL
                         AND DATEDIFF(MINUTE,GETUTCDATE(),t.SLAdeadline) < 60                      THEN 'At Risk'
                    WHEN t.SLAdeadline IS NOT NULL                                                 THEN 'On Track'
                    ELSE 'On Track'
                END AS SLAStatus,
                CASE WHEN t.SLAdeadline IS NOT NULL
                     THEN DATEDIFF(MINUTE,GETUTCDATE(),t.SLAdeadline)
                     ELSE NULL
                END AS MinutesRemaining
            FROM Tickets t
            ${joinClause}
            WHERE t.TicketID = @TicketID
        `;

        const result = await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(query);

        res.json(result.recordset[0] || {});
    } catch (err) {
        console.error('Ticket SLA detail error:', err);
        // Return a safe empty object so the UI renders gracefully
        res.json({
            SLAStatus: 'On Track',
            MinutesRemaining: null,
            FirstResponseHours: 4,
            ResolutionHours: 24,
        });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// COMMENTS
// ══════════════════════════════════════════════════════════════════════════
app.post('/api/tickets/:id/comments', async (req, res) => {
    const { Comment, UserID, IsInternal } = req.body;
    const ticketId = req.params.id;
    
    console.log('Comment received');
    
    try {
        const pool = await getConnection();
        
        // Simple insert without parameters
        const userIdValue = UserID || 1;
        const isInternalValue = IsInternal ? 1 : 0;
        
        const query = `
            INSERT INTO TicketComments (TicketID, UserID, CommentText, IsInternal, CreatedAt)
            VALUES (${ticketId}, ${userIdValue}, '${Comment}', ${isInternalValue}, GETUTCDATE())
        `;
        
        await pool.request().query(query);
        
        res.json({ message: 'Comment added' });
        
    } catch (err) {
        console.error('Error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// CANNED RESPONSES
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/canned-responses', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .query(`SELECT ResponseID,Title,Content,Category FROM CannedResponses ORDER BY Title`);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Canned responses error:', err);
        res.json([]);
    }
});

app.get('/api/canned-responses/:id', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('ResponseID', sql.Int, req.params.id)
            .query(`SELECT * FROM CannedResponses WHERE ResponseID=@ResponseID`);
        if (!result.recordset.length) return res.status(404).json({ error: 'Not found' });
        res.json(result.recordset[0]);
    } catch (err) {
        console.error('Canned response detail error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// DASHBOARD STATS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/dashboard/stats', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                COUNT(*) AS TotalTickets,
                SUM(CASE WHEN Status='open'        THEN 1 ELSE 0 END) AS OpenTickets,
                SUM(CASE WHEN Status='in_progress'  THEN 1 ELSE 0 END) AS InProgressTickets,
                SUM(CASE WHEN Status='resolved'     THEN 1 ELSE 0 END) AS ResolvedTickets,
                SUM(CASE WHEN Status='closed'       THEN 1 ELSE 0 END) AS ClosedTickets,
                SUM(CASE WHEN Priority='high'       THEN 1 ELSE 0 END) AS HighPriorityTickets,
                SUM(CASE
                    WHEN SLAdeadline IS NOT NULL
                     AND SLAdeadline < GETUTCDATE()
                     AND Status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS SLABreached
            FROM Tickets
        `);
        res.json(result.recordset[0] || {});
    } catch (err) {
        console.error('Stats error:', err);
        res.json({});
    }
});

// ══════════════════════════════════════════════════════════════════════════
// AGENTS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/agents', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .query(`SELECT UserID,FullName,Email FROM Users WHERE Role IN ('admin','agent') AND IsActive=1 ORDER BY FullName`);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Agents error:', err);
        res.json([]);
    }
});

app.get('/api/agents/performance', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                u.UserID, u.FullName,
                COUNT(t.TicketID) AS TotalAssigned,
                SUM(CASE WHEN t.Status='resolved' THEN 1 ELSE 0 END) AS ResolvedCount,
                SUM(CASE
                    WHEN t.SLAdeadline IS NOT NULL
                     AND t.SLAdeadline < GETUTCDATE()
                     AND t.Status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS SLABreaches,
                COUNT(CASE WHEN t.Status NOT IN ('resolved','closed') THEN 1 END) AS ActiveTickets,
                ISNULL(SUM(
                    CASE WHEN t.Priority='high'   AND t.Status NOT IN ('resolved','closed') THEN 3
                         WHEN t.Priority='medium' AND t.Status NOT IN ('resolved','closed') THEN 2
                         WHEN t.Priority='low'    AND t.Status NOT IN ('resolved','closed') THEN 1
                         ELSE 0 END
                ),0) AS WorkloadScore
            FROM Users u
            LEFT JOIN Tickets t ON u.UserID = t.AssignedAgentID
            WHERE u.Role IN ('admin','agent') AND u.IsActive=1
            GROUP BY u.UserID, u.FullName
            ORDER BY ResolvedCount DESC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Agent performance error:', err);
        res.json([]);
    }
});

app.get('/api/agents/workload', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                u.UserID, u.FullName, u.Email,
                COUNT(CASE WHEN t.Status NOT IN ('resolved','closed') THEN 1 END) AS ActiveTickets,
                COUNT(CASE WHEN t.Priority='high'   AND t.Status NOT IN ('resolved','closed') THEN 1 END) AS HighPriorityActive,
                COUNT(CASE WHEN t.Priority='medium' AND t.Status NOT IN ('resolved','closed') THEN 1 END) AS MedPriorityActive,
                ISNULL(SUM(
                    CASE WHEN t.Priority='high'   AND t.Status NOT IN ('resolved','closed') THEN 3
                         WHEN t.Priority='medium' AND t.Status NOT IN ('resolved','closed') THEN 2
                         WHEN t.Priority='low'    AND t.Status NOT IN ('resolved','closed') THEN 1
                         ELSE 0 END
                ),0) AS WorkloadScore
            FROM Users u
            LEFT JOIN Tickets t ON u.UserID = t.AssignedAgentID
            WHERE u.Role IN ('admin','agent') AND u.IsActive=1
            GROUP BY u.UserID, u.FullName, u.Email
            ORDER BY WorkloadScore ASC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Workload error:', err);
        res.json([]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// ATTACHMENTS
// ══════════════════════════════════════════════════════════════════════════
app.post('/api/tickets/:id/attachments', upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'No file uploaded' });
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID',   sql.Int,      ticketId)
            .input('FileName',   sql.NVarChar, file.originalname)
            .input('FilePath',   sql.NVarChar, file.path)
            .input('FileSize',   sql.Int,      file.size)
            .input('UploadedBy', sql.Int,      4)
            .query(`INSERT INTO TicketAttachments (TicketID,FileName,FilePath,FileSize,UploadedBy) VALUES (@TicketID,@FileName,@FilePath,@FileSize,@UploadedBy)`);
        res.json({ message: 'Uploaded' });
    } catch (err) {
        console.error('Attachment upload error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tickets/:id/attachments', async (req, res) => {
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.json([]);
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(`SELECT * FROM TicketAttachments WHERE TicketID=@TicketID ORDER BY UploadedAt DESC`);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Attachments list error:', err);
        res.json([]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// CSAT
// ══════════════════════════════════════════════════════════════════════════
app.post('/api/tickets/:id/csat', async (req, res) => {
    const { Score, Feedback } = req.body;
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('TicketID', sql.Int,      ticketId)
            .input('Score',    sql.Int,      Score)
            .input('Feedback', sql.NVarChar, Feedback || '')
            .query(`UPDATE Tickets SET CSATScore=@Score, CSATFeedback=@Feedback WHERE TicketID=@TicketID`);
        res.json({ message: 'Thank you!' });
    } catch (err) {
        console.error('CSAT error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// EXPORT
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/export/tickets', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT
                t.TicketNumber, t.Title, t.Status, t.Priority, t.Category,
                t.CreatedAt, t.ResolvedAt,
                ISNULL(t.CSATScore, 0) AS CSATScore,
                DATEDIFF(HOUR,t.CreatedAt,ISNULL(t.ResolvedAt,GETUTCDATE())) AS ResolutionHours,
                u.FullName AS RequesterName,
                a.FullName AS AgentName
            FROM Tickets t
            LEFT JOIN Users u ON t.RequesterID     = u.UserID
            LEFT JOIN Users a ON t.AssignedAgentID = a.UserID
            ORDER BY t.CreatedAt DESC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Export error:', err);
        res.json([]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// AUTO ASSIGNMENT RULES
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/auto-assign-rules', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT r.*, u.FullName AS AgentName
            FROM AutoAssignmentRules r
            LEFT JOIN Users u ON r.AgentID = u.UserID
            WHERE r.IsActive=1
            ORDER BY r.RuleID
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Auto rules error:', err);
        res.json([]);
    }
});

app.post('/api/auto-assign-rules', async (req, res) => {
    const { ConditionType, ConditionValue, AgentID } = req.body;
    try {
        const pool = await getConnection();
        await pool.request()
            .input('RuleName',       sql.NVarChar, `${ConditionType}_${ConditionValue}`)
            .input('ConditionType',  sql.NVarChar, ConditionType)
            .input('ConditionValue', sql.NVarChar, ConditionValue)
            .input('AgentID',        sql.Int,      AgentID)
            .query(`INSERT INTO AutoAssignmentRules (RuleName,ConditionType,ConditionValue,AgentID) VALUES (@RuleName,@ConditionType,@ConditionValue,@AgentID)`);
        res.json({ message: 'Rule added' });
    } catch (err) {
        console.error('Add rule error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/auto-assign-rules/:id', async (req, res) => {
    try {
        const pool = await getConnection();
        await pool.request()
            .input('RuleID', sql.Int, req.params.id)
            .query(`UPDATE AutoAssignmentRules SET IsActive=0 WHERE RuleID=@RuleID`);
        res.json({ message: 'Deleted' });
    } catch (err) {
        console.error('Delete rule error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// CUSTOM FIELDS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/custom-fields', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .query(`SELECT * FROM CustomFields WHERE IsActive=1 ORDER BY FieldID`);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Custom fields error:', err);
        res.json([]);
    }
});

app.post('/api/custom-fields', async (req, res) => {
    const { name, type, options } = req.body;
    try {
        const pool = await getConnection();
        await pool.request()
            .input('FieldName', sql.NVarChar, name)
            .input('FieldType', sql.NVarChar, type)
            .input('Options',   sql.NVarChar, options || null)
            .query(`INSERT INTO CustomFields (FieldName,FieldType,Options) VALUES (@FieldName,@FieldType,@Options)`);
        res.json({ message: 'Field added' });
    } catch (err) {
        console.error('Custom field add error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// AUDIT LOGS
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/tickets/:id/audit', async (req, res) => {
    const ticketId = parseInt(req.params.id);
    if (isNaN(ticketId)) return res.json([]);
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(`SELECT * FROM TicketAuditLog WHERE TicketID=@TicketID ORDER BY CreatedAt DESC`);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Audit log error:', err);
        res.json([]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// KNOWLEDGE BASE
// ══════════════════════════════════════════════════════════════════════════
app.get('/api/kb/articles', async (req, res) => {
    const { search, category } = req.query;
    try {
        const pool = await getConnection();
        const request = pool.request();
        let conditions = [`a.IsPublished = 1`];

        if (category && category !== 'all') {
            request.input('Category', sql.NVarChar, category);
            conditions.push(`a.Category = @Category`);
        }
        if (search) {
            request.input('Search', sql.NVarChar, `%${search}%`);
            conditions.push(`(a.Title LIKE @Search OR a.Content LIKE @Search OR ISNULL(a.Tags,'') LIKE @Search)`);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const result = await request.query(`
            SELECT
                a.ArticleID, a.Title, a.Summary, a.Content, a.Category,
                a.Tags, a.ViewCount, a.HelpfulCount, a.NotHelpfulCount,
                a.IsPublished, a.CreatedAt, a.UpdatedAt,
                u.FullName AS AuthorName
            FROM KBArticles a
            LEFT JOIN Users u ON a.AuthorID = u.UserID
            ${where}
            ORDER BY a.ViewCount DESC, a.CreatedAt DESC
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('KB articles error:', err);
        res.json(getMockKBArticles(search, category));
    }
});

app.get('/api/kb/articles/:id', async (req, res) => {
    const articleId = parseInt(req.params.id);
    if (isNaN(articleId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('ArticleID', sql.Int, articleId)
            .query(`UPDATE KBArticles SET ViewCount=ISNULL(ViewCount,0)+1 WHERE ArticleID=@ArticleID`);
        const result = await pool.request()
            .input('ArticleID', sql.Int, articleId)
            .query(`
                SELECT a.*, u.FullName AS AuthorName
                FROM KBArticles a
                LEFT JOIN Users u ON a.AuthorID=u.UserID
                WHERE a.ArticleID=@ArticleID AND a.IsPublished=1
            `);
        if (!result.recordset.length) return res.status(404).json({ error: 'Not found' });
        res.json(result.recordset[0]);
    } catch (err) {
        console.error('KB article detail error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/kb/articles', async (req, res) => {
    const { Title, Summary, Content, Category, Tags, AuthorID } = req.body;
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('Title',    sql.NVarChar, Title)
            .input('Summary',  sql.NVarChar, Summary  || '')
            .input('Content',  sql.NVarChar, Content)
            .input('Category', sql.NVarChar, Category || 'General')
            .input('Tags',     sql.NVarChar, Tags     || '')
            .input('AuthorID', sql.Int,      AuthorID || 1)
            .query(`
                INSERT INTO KBArticles (Title,Summary,Content,Category,Tags,AuthorID,IsPublished)
                OUTPUT INSERTED.*
                VALUES (@Title,@Summary,@Content,@Category,@Tags,@AuthorID,1)
            `);
        res.status(201).json(result.recordset[0]);
    } catch (err) {
        console.error('KB create error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/kb/articles/:id', async (req, res) => {
    const { Title, Summary, Content, Category, Tags, IsPublished } = req.body;
    const articleId = parseInt(req.params.id);
    if (isNaN(articleId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        await pool.request()
            .input('ArticleID',  sql.Int,      articleId)
            .input('Title',      sql.NVarChar, Title)
            .input('Summary',    sql.NVarChar, Summary   || '')
            .input('Content',    sql.NVarChar, Content)
            .input('Category',   sql.NVarChar, Category)
            .input('Tags',       sql.NVarChar, Tags      || '')
            .input('IsPublished',sql.Bit,      IsPublished ? 1 : 0)
            .query(`
                UPDATE KBArticles
                SET Title=@Title, Summary=@Summary, Content=@Content,
                    Category=@Category, Tags=@Tags, IsPublished=@IsPublished,
                    UpdatedAt=GETUTCDATE()
                WHERE ArticleID=@ArticleID
            `);
        res.json({ message: 'Updated' });
    } catch (err) {
        console.error('KB update error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/kb/articles/:id/vote', async (req, res) => {
    const { helpful } = req.body;
    const articleId = parseInt(req.params.id);
    if (isNaN(articleId)) return res.status(400).json({ error: 'Invalid ID' });
    try {
        const pool = await getConnection();
        const col = helpful ? 'HelpfulCount' : 'NotHelpfulCount';
        await pool.request()
            .input('ArticleID', sql.Int, articleId)
            .query(`UPDATE KBArticles SET ${col}=ISNULL(${col},0)+1 WHERE ArticleID=@ArticleID`);
        res.json({ message: 'Vote recorded' });
    } catch (err) {
        console.error('KB vote error:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/kb/categories', async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().query(`
            SELECT Category, COUNT(*) AS ArticleCount
            FROM KBArticles
            WHERE IsPublished=1
            GROUP BY Category
            ORDER BY Category
        `);
        res.json(result.recordset || []);
    } catch (err) {
        console.error('KB categories error:', err);
        res.json([
            { Category: 'General',   ArticleCount: 2 },
            { Category: 'Technical', ArticleCount: 1 },
            { Category: 'Billing',   ArticleCount: 1 },
            { Category: 'Account',   ArticleCount: 2 },
        ]);
    }
});

// ══════════════════════════════════════════════════════════════════════════
// AI CHATBOT
// ══════════════════════════════════════════════════════════════════════════
app.post('/api/chatbot/message', async (req, res) => {
    const { message, conversationHistory } = req.body;
    if (!message) return res.status(400).json({ error: 'Message required' });

    let kbContext = getDefaultKBContext();
    try {
        const pool = await getConnection();
        const kbResult = await pool.request()
            .query(`SELECT TOP 5 Title, Summary, Content, Category FROM KBArticles WHERE IsPublished=1 ORDER BY ViewCount DESC`);
        if ((kbResult.recordset || []).length) {
            kbContext = '\n\nKnowledge Base Articles:\n' + kbResult.recordset.map(a =>
                `[${a.Category}] ${a.Title}: ${a.Summary || a.Content.substring(0, 200)}`
            ).join('\n');
        }
    } catch (_) { /* use default */ }

    const systemPrompt = `You are ServiceNet's helpful AI support assistant. You help users with support tickets, account issues, billing questions, and general inquiries.

You have access to the following knowledge base:${kbContext}

Guidelines:
- Be concise, friendly, and professional
- If you can answer from the knowledge base, do so clearly
- If someone needs to create a ticket, encourage them to use the "New Ticket" button
- For urgent issues, suggest escalating to a human agent
- Keep responses under 150 words
- Use bullet points for multi-step instructions
- Never make up specific pricing or account details`;

    try {
        const messages = [
            ...(conversationHistory || []).slice(-6),
            { role: 'user', content: message }
        ];

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'claude-sonnet-4-20250514',
                max_tokens: 300,
                system: systemPrompt,
                messages
            })
        });

        if (!response.ok) throw new Error(`API error: ${response.status}`);
        const data = await response.json();
        const reply = data.content?.[0]?.text || 'I apologize, I could not process that. Please try again.';
        res.json({ reply, timestamp: new Date().toISOString() });
    } catch (err) {
        console.error('Chatbot error:', err.message);
        res.json({
            reply: getFallbackResponse(message),
            timestamp: new Date().toISOString()
        });
    }
});

// ── Chatbot helpers ────────────────────────────────────────────────────────
function getFallbackResponse(message) {
    const msg = (message || '').toLowerCase();
    if (msg.includes('ticket') && (msg.includes('create') || msg.includes('new') || msg.includes('submit')))
        return 'To create a new ticket, click the "New Ticket" button in the top-left sidebar. Fill in the subject, description, priority, and category, then submit.';
    if (msg.includes('password') || msg.includes('login') || msg.includes('sign in'))
        return 'For password resets, go to the login page and click "Forgot Password". If you\'re still having trouble, please create a support ticket and our team will help you within 24 hours.';
    if (msg.includes('billing') || msg.includes('invoice') || msg.includes('payment'))
        return 'For billing questions, please create a ticket with the "Billing" category. Our billing team responds within 4 hours on business days.';
    if (msg.includes('sla') || msg.includes('deadline') || msg.includes('response time'))
        return 'Our SLA targets: High priority — 4h resolution, Medium — 24h, Low — 72h. You can view your ticket\'s SLA status in the ticket details panel.';
    if (msg.includes('status') || msg.includes('update') || msg.includes('track'))
        return 'You can track your ticket status in the Tickets view. Statuses are: Open → Pending → Solved → Closed.';
    if (msg.includes('hello') || msg.includes('hi') || msg.includes('hey'))
        return 'Hello! I\'m ServiceNet\'s AI assistant. I can help you with ticket creation, account issues, billing questions, and more. What can I help you with today?';
    return 'I\'m here to help! For complex issues, please create a support ticket using the "New Ticket" button. Our agents typically respond within a few hours.';
}

function getDefaultKBContext() {
    return `
- Password Reset: Go to login page, click Forgot Password, follow email instructions
- Create Ticket: Click New Ticket in sidebar, fill subject/description/priority/category
- SLA Policies: High=4h, Medium=24h, Low=72h resolution targets
- Billing: Contact billing team via ticket with Billing category
- Account Issues: Use Account category when creating tickets`;
}

function getMockKBArticles(search, category) {
    const articles = [
        { ArticleID:1, Title:'How to Reset Your Password', Summary:'Step-by-step guide to reset your account password.', Content:'Navigate to the login page and click "Forgot Password". Enter your email address and check your inbox for the reset link. The link expires in 24 hours.', Category:'Account', Tags:'password,login,reset', ViewCount:142, HelpfulCount:38, NotHelpfulCount:2, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Support Team' },
        { ArticleID:2, Title:'Understanding SLA Policies', Summary:'Learn about our SLA response and resolution times.', Content:'High priority: 4h resolution. Medium: 24h resolution. Low: 72h resolution.', Category:'General', Tags:'sla,policy', ViewCount:98, HelpfulCount:45, NotHelpfulCount:3, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Support Team' },
        { ArticleID:3, Title:'How to Create a Support Ticket', Summary:'Guide to submitting a new support request.', Content:'Click "New Ticket" in the sidebar. Fill in Title, Description, Priority, Category. Submit and track progress.', Category:'General', Tags:'ticket,create', ViewCount:201, HelpfulCount:67, NotHelpfulCount:1, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Support Team' },
        { ArticleID:4, Title:'Billing & Invoice Questions', Summary:'Common billing questions and how to get help.', Content:'For billing issues, create a ticket with the Billing category. Our billing team responds within 4 business hours.', Category:'Billing', Tags:'billing,invoice', ViewCount:76, HelpfulCount:29, NotHelpfulCount:4, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Billing Team' },
        { ArticleID:5, Title:'Troubleshooting Login Issues', Summary:'Resolve common login and authentication problems.', Content:'1) Clear browser cookies. 2) Try incognito window. 3) Check Caps Lock. 4) Reset password if needed.', Category:'Technical', Tags:'login,auth', ViewCount:134, HelpfulCount:52, NotHelpfulCount:6, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Technical Team' },
        { ArticleID:6, Title:'Account Settings & Profile', Summary:'How to manage account settings and profile info.', Content:'Access account settings from the profile icon. Update display name, email, notification preferences, and password.', Category:'Account', Tags:'account,settings', ViewCount:89, HelpfulCount:33, NotHelpfulCount:2, IsPublished:true, CreatedAt:new Date().toISOString(), AuthorName:'Support Team' },
    ];
    let filtered = articles;
    if (category && category !== 'all') filtered = filtered.filter(a => a.Category === category);
    if (search) {
        const s = search.toLowerCase();
        filtered = filtered.filter(a =>
            a.Title.toLowerCase().includes(s) || a.Content.toLowerCase().includes(s) || a.Tags.toLowerCase().includes(s)
        );
    }
    return filtered;
}

// ══════════════════════════════════════════════════════════════════════════
// SAVED FILTERS
// ══════════════════════════════════════════════════════════════════════════
app.post('/api/save-filter', async (req, res) => {
    try {
        const { filterName, filterData, userId } = req.body;
        const pool = await getConnection();
        await pool.request()
            .input('FilterName', sql.NVarChar, filterName)
            .input('FilterData', sql.NVarChar, JSON.stringify(filterData))
            .input('UserID',     sql.Int,      userId || 4)
            .query(`INSERT INTO SavedFilters (FilterName,FilterData,UserID,CreatedAt) VALUES (@FilterName,@FilterData,@UserID,GETDATE())`);
        res.json({ success: true });
    } catch (err) {
        // Non-fatal — table may not exist
        res.json({ success: false });
    }
});

// ══════════════════════════════════════════════════════════════════════════
// HEALTH
// ══════════════════════════════════════════════════════════════════════════
app.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Get comments for a ticket
app.get('/api/tickets/:id/comments', async (req, res) => {
    const ticketId = req.params.id;
    const includeInternal = req.query.includeInternal === 'true';
    
    try {
        const pool = await getConnection();
        
        let query = `
            SELECT c.*, u.FullName, u.Role
            FROM TicketComments c
            JOIN Users u ON c.UserID = u.UserID
            WHERE c.TicketID = @TicketID
        `;
        
        if (!includeInternal) {
            query += ` AND c.IsInternal = 0`;
        }
        
        query += ` ORDER BY c.CreatedAt ASC`;
        
        const result = await pool.request()
            .input('TicketID', sql.Int, ticketId)
            .query(query);
        
        res.json(result.recordset || []);
    } catch (err) {
        console.error('Get comments error:', err);
        res.status(500).json({ error: err.message });
    }
});
// ══════════════════════════════════════════════════════════════════════════
// START
// ════════════════════════════════════════════════════
app.listen(PORT, async () => {
    console.log(`\n🚀 ServiceNet API running on http://localhost:${PORT}`);
    await ensureSchema();
    console.log(`✅ All endpoints ready\n`);
});
