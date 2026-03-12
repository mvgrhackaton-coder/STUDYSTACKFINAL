import express from "express";
import { createServer as createViteServer } from "vite";
import pg from "pg";
import dotenv from "dotenv";
import multer from "multer";
import path from "path";
import fs from "fs";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import jwksClient from "jwks-rsa";
import nodemailer from "nodemailer";

dotenv.config();

const { Pool } = pg;
const JWT_SECRET = process.env.JWT_SECRET || "academia_secret_key";

// Ensure uploads directory exists
const uploadsDir = path.join(process.cwd(), "public", "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure Multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});
const upload = multer({ storage });

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Database connection
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const pgUser = process.env.PGUSER?.trim();
  const pgPassword = process.env.PGPASSWORD?.trim();
  const pgHost = process.env.PGHOST?.trim() || "ep-winter-night-a1oi1llv-pooler.ap-southeast-1.aws.neon.tech";
  const pgDatabase = process.env.PGDATABASE?.trim() || "neondb";
  
  console.log("Database connection attempt with parameters:");
  console.log(`- DATABASE_URL: ${databaseUrl ? "Set (Masked)" : "Not Set"}`);
  console.log(`- PGUSER: ${pgUser || "Not Set"}`);
  console.log(`- PGHOST: ${pgHost}`);
  console.log(`- PGDATABASE: ${pgDatabase}`);
  console.log(`- PGPASSWORD: ${pgPassword ? "Set (Masked)" : "Not Set"}`);

  if (!databaseUrl && !pgUser) {
    console.error("CRITICAL: Neither DATABASE_URL nor PGUSER environment variables are set.");
  }

  const poolConfig: any = {
    ssl: (databaseUrl?.includes("sslmode=require") || databaseUrl?.includes("neon.tech") || pgHost.includes("neon.tech"))
      ? { rejectUnauthorized: false } 
      : false,
  };

  if (pgUser && pgPassword) {
    poolConfig.user = pgUser;
    poolConfig.password = pgPassword;
    poolConfig.host = pgHost;
    poolConfig.database = pgDatabase;
    poolConfig.port = 5432;
  } else if (databaseUrl) {
    poolConfig.connectionString = databaseUrl;
  }

  const pool = new Pool(poolConfig);

  // Test database connection
  pool.on('error', (err) => {
    console.error('Unexpected error on idle database client', err);
  });

  // Initialize tables
  const initDb = async () => {
    let client;
    try {
      console.log(`Connecting to database using ${pgUser && pgPassword ? "PGUSER/PGPASSWORD" : "DATABASE_URL"}...`);
      client = await pool.connect();
      console.log("Successfully connected to the database");
      
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          email TEXT UNIQUE NOT NULL,
          password TEXT NOT NULL,
          username TEXT NOT NULL,
          roll_no TEXT,
          role TEXT DEFAULT 'User',
          is_verified BOOLEAN DEFAULT false,
          verification_code TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        -- Add columns if they don't exist
        DO $$ 
        BEGIN 
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='is_verified') THEN
            ALTER TABLE users ADD COLUMN is_verified BOOLEAN DEFAULT false;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='verification_code') THEN
            ALTER TABLE users ADD COLUMN verification_code TEXT;
          END IF;
        END $$;

        CREATE TABLE IF NOT EXISTS subjects (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          category TEXT NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS files (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          subject_id UUID REFERENCES subjects(id) ON DELETE CASCADE,
          category TEXT NOT NULL,
          file_name TEXT NOT NULL,
          file_url TEXT NOT NULL,
          student_name TEXT,
          roll_no TEXT,
          unit_no TEXT,
          uploaded_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS reports (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          description TEXT NOT NULL,
          reported_by TEXT NOT NULL,
          user_id TEXT,
          reply TEXT,
          status TEXT DEFAULT 'Open',
          timestamp TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS announcements (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          message TEXT NOT NULL,
          type TEXT DEFAULT 'info',
          is_active BOOLEAN DEFAULT true,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS checkouts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          file_id UUID,
          file_name TEXT NOT NULL,
          category TEXT NOT NULL,
          user_role TEXT NOT NULL,
          timestamp TIMESTAMP WITH TIME ZONE DEFAULT NOW()
        );
      `);
      console.log("Database tables initialized");
    } catch (err: any) {
      console.error("Error initializing database:");
      console.error(`- Message: ${err.message}`);
      console.error(`- Code: ${err.code}`);
      console.error(`- Detail: ${err.detail}`);
      console.error(`- Severity: ${err.severity}`);
    } finally {
      if (client) client.release();
    }
  };

  await initDb();

  app.use(express.json());
  app.use("/uploads", express.static(uploadsDir));

  // --- API ROUTES ---

  // Email Transporter
  const smtpPort = parseInt(process.env.SMTP_PORT || "465");
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: smtpPort,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : smtpPort === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    tls: {
      rejectUnauthorized: false
    }
  });

  const sendVerificationEmail = async (email: string, code: string) => {
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
      console.warn("SMTP credentials not set. Verification code:", code);
      return;
    }
    
    await transporter.sendMail({
      from: `"AcademiaHub" <${process.env.SMTP_USER}>`,
      to: email,
      subject: "Verify your AcademiaHub Account",
      text: `Your verification code is: ${code}`,
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; rounded: 12px;">
          <h2 style="color: #4f46e5;">Welcome to AcademiaHub!</h2>
          <p>Thank you for registering. Please use the following code to verify your account:</p>
          <div style="background-color: #f8fafc; padding: 20px; text-align: center; font-size: 32px; font-weight: bold; letter-spacing: 4px; color: #1e293b; border-radius: 8px; margin: 20px 0;">
            ${code}
          </div>
          <p style="color: #64748b; font-size: 14px;">If you didn't create an account, you can safely ignore this email.</p>
        </div>
      `,
    });
  };

  // Auth Routes
  app.get("/api/auth/me", async (req: any, res) => {
    try {
      // Mock user since auth is removed
      res.json({
        id: 'guest_student',
        username: 'Guest Student',
        email: 'guest@college.edu',
        role: 'User',
        roll_no: 'GUEST'
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });
  app.post("/api/auth/signup", async (req, res) => {
    try {
      const { email, password, username, roll_no } = req.body;
      
      // Check if user exists
      const userCheck = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
      if (userCheck.rows.length > 0) {
        return res.status(400).json({ error: "User already exists" });
      }

      const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
      const hashedPassword = await bcrypt.hash(password, 10);
      
      const result = await pool.query(
        "INSERT INTO users (email, password, username, roll_no, role, verification_code, is_verified) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, email, username, roll_no, role, is_verified",
        [email, hashedPassword, username, roll_no, "User", verificationCode, false]
      );

      const user = result.rows[0];
      
      try {
        await sendVerificationEmail(email, verificationCode);
      } catch (emailErr) {
        console.error("Failed to send verification email:", emailErr);
      }

      res.json({ 
        message: "Registration successful. Please check your email for verification code.",
        user 
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/auth/verify", async (req, res) => {
    try {
      const { email, code } = req.body;
      
      const result = await pool.query(
        "SELECT * FROM users WHERE email = $1 AND verification_code = $2",
        [email, code]
      );

      if (result.rows.length === 0) {
        return res.status(400).json({ error: "Invalid verification code" });
      }

      const user = result.rows[0];
      await pool.query(
        "UPDATE users SET is_verified = true, verification_code = NULL WHERE id = $1",
        [user.id]
      );

      const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET);
      
      res.json({ 
        message: "Account verified successfully",
        user: {
          id: user.id,
          email: user.email,
          username: user.username,
          roll_no: user.roll_no,
          role: user.role,
          is_verified: true
        },
        token 
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
      
      if (result.rows.length === 0) {
        return res.status(400).json({ error: "Invalid credentials" });
      }

      const user = result.rows[0];
      const isMatch = await bcrypt.compare(password, user.password);
      
      if (!isMatch) {
        return res.status(400).json({ error: "Invalid credentials" });
      }

      if (!user.is_verified) {
        return res.status(403).json({ 
          error: "Account not verified", 
          needsVerification: true,
          email: user.email 
        });
      }

      const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET);
      
      const { password: _, verification_code: __, ...userWithoutSensitiveData } = user;
      res.json({ user: userWithoutSensitiveData, token });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Health Check
  app.get("/api/health", async (req, res) => {
    try {
      const client = await pool.connect();
      const result = await client.query("SELECT NOW()");
      client.release();
      res.json({ status: "ok", time: result.rows[0].now });
    } catch (err) {
      console.error(err);
      res.status(500).json({ status: "error", message: "Database connection failed" });
    }
  });

  // Subjects
  app.get("/api/subjects", async (req, res) => {
    try {
      const { category } = req.query;
      let query = "SELECT * FROM subjects";
      const params = [];
      if (category) {
        query += " WHERE category = $1";
        params.push(category);
      }
      query += " ORDER BY name ASC";
      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/subjects", async (req, res) => {
    try {
      const { name, category } = req.body;
      const result = await pool.query(
        "INSERT INTO subjects (name, category) VALUES ($1, $2) RETURNING *",
        [name, category]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put("/api/subjects/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { name } = req.body;
      const result = await pool.query(
        "UPDATE subjects SET name = $1 WHERE id = $2 RETURNING *",
        [name, id]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete("/api/subjects/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await pool.query("DELETE FROM subjects WHERE id = $1", [id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Files
  app.get("/api/files", async (req, res) => {
    try {
      const { subject_id, category, unit_no } = req.query;
      let query = "SELECT * FROM files WHERE 1=1";
      const params = [];
      let paramIndex = 1;

      if (subject_id) {
        query += ` AND subject_id = $${paramIndex++}`;
        params.push(subject_id);
      }
      if (category) {
        query += ` AND category = $${paramIndex++}`;
        params.push(category);
      }
      if (unit_no && unit_no !== "all") {
        query += ` AND unit_no = $${paramIndex++}`;
        params.push(unit_no);
      }

      query += " ORDER BY uploaded_at DESC";
      const result = await pool.query(query, params);
      res.json(result.rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/files", upload.single("file"), async (req, res) => {
    try {
      const { subject_id, category, file_name, student_name, roll_no, unit_no } = req.body;
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });

      const file_url = `/uploads/${file.filename}`;

      const result = await pool.query(
        `INSERT INTO files (subject_id, category, file_name, file_url, student_name, roll_no, unit_no) 
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [subject_id, category, file_name, file_url, student_name, roll_no, unit_no]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put("/api/files/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { file_name } = req.body;
      const result = await pool.query(
        "UPDATE files SET file_name = $1 WHERE id = $2 RETURNING *",
        [file_name, id]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete("/api/files/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await pool.query("DELETE FROM files WHERE id = $1", [id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Reports
  app.get("/api/reports", async (req, res) => {
    try {
      const result = await pool.query("SELECT * FROM reports ORDER BY timestamp DESC");
      res.json(result.rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/reports", async (req, res) => {
    try {
      const { description, reported_by, user_id } = req.body;
      const result = await pool.query(
        "INSERT INTO reports (description, reported_by, user_id) VALUES ($1, $2, $3) RETURNING *",
        [description, reported_by, user_id]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put("/api/reports/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { reply, status } = req.body;
      const result = await pool.query(
        "UPDATE reports SET reply = $1, status = $2 WHERE id = $3 RETURNING *",
        [reply, status, id]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete("/api/reports/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await pool.query("DELETE FROM reports WHERE id = $1", [id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Announcements
  app.get("/api/announcements", async (req, res) => {
    try {
      const result = await pool.query(
        "SELECT * FROM announcements WHERE is_active = true ORDER BY created_at DESC LIMIT 1"
      );
      res.json(result.rows[0] || null);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/api/announcements/all", async (req, res) => {
    try {
      const result = await pool.query("SELECT * FROM announcements ORDER BY created_at DESC");
      res.json(result.rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/announcements", async (req, res) => {
    try {
      const { message, type } = req.body;
      // Deactivate others
      await pool.query("UPDATE announcements SET is_active = false WHERE is_active = true");
      // Insert new
      const result = await pool.query(
        "INSERT INTO announcements (message, type, is_active) VALUES ($1, $2, true) RETURNING *",
        [message, type || "info"]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put("/api/announcements/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { is_active } = req.body;
      const result = await pool.query(
        "UPDATE announcements SET is_active = $1 WHERE id = $2 RETURNING *",
        [is_active, id]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Checkouts (Logs)
  app.get("/api/checkouts", async (req, res) => {
    try {
      const result = await pool.query("SELECT * FROM checkouts ORDER BY timestamp DESC LIMIT 100");
      res.json(result.rows);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post("/api/checkouts", async (req, res) => {
    try {
      const { file_id, file_name, category, user_role } = req.body;
      const result = await pool.query(
        "INSERT INTO checkouts (file_id, file_name, category, user_role) VALUES ($1, $2, $3, $4) RETURNING *",
        [file_id, file_name, category, user_role]
      );
      res.json(result.rows[0]);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete("/api/checkouts/:id", async (req, res) => {
    try {
      const { id } = req.params;
      await pool.query("DELETE FROM checkouts WHERE id = $1", [id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Catch-all for /api/* to prevent Vite SPA fallback from returning HTML
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  // --- VITE MIDDLEWARE ---

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static("dist"));
    app.get("*", (req, res) => {
      res.sendFile("dist/index.html", { root: "." });
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
