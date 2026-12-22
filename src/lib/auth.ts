import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { compare } from "bcryptjs";
import { db } from "@/lib/db";
import { normalizeEmail, normalizedEmailSql } from "@/lib/email-match";

// Extend NextAuth types to include our custom fields
declare module "next-auth" {
  interface User {
    id: string;
    email: string;
    name: string;
    role: string;
    forcePasswordChange: boolean;
  }
  interface Session {
    user: {
      id: number;
      email: string;
      name: string;
      role: string;
      forcePasswordChange: boolean;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: number;
    role: string;
    forcePasswordChange: boolean;
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null;
        }

        // Look up user by email
        let { rows } = await db.query(
          "SELECT id, email, password_hash, full_name, role, is_active, force_password_change FROM users WHERE email = $1",
          [credentials.email.trim().toLowerCase()],
        );

        // No exact match: retry ignoring a "+tag" (e.g. name+hogansmith@gmail.com),
        // same rule as the reset forms. Only accept a single match, never guess.
        if (rows.length === 0) {
          const fallback = await db.query(
            `SELECT id, email, password_hash, full_name, role, is_active, force_password_change FROM users WHERE ${normalizedEmailSql("email")} = $1`,
            [normalizeEmail(credentials.email)],
          );
          if (fallback.rows.length === 1) rows = fallback.rows;
        }

        const user = rows[0];
        if (!user) return null;

        // Check if account is active
        if (!user.is_active) return null;

        // Verify password (bcrypt hash from MySQL migrated directly)
        const isValid = await compare(credentials.password, user.password_hash);
        if (!isValid) return null;

        // Update last_login
        await db.query("UPDATE users SET last_login = NOW() WHERE id = $1", [
          user.id,
        ]);

        // Log login activity
        await db.query(
          "INSERT INTO activity_log (user_id, action, description, created_at) VALUES ($1, $2, $3, NOW())",
          [user.id, "user_login", `${user.full_name} logged in`],
        );

        return {
          id: String(user.id),
          email: user.email,
          name: user.full_name,
          role: user.role,
          forcePasswordChange: user.force_password_change,
        };
      },
    }),
  ],

  callbacks: {
    async jwt({ token, user }) {
      // On sign-in, add custom fields to JWT
      if (user) {
        token.id = Number(user.id);
        token.name = user.name;
        token.role = user.role;
        token.forcePasswordChange = user.forcePasswordChange;
      }
      // Always refresh role, name, and forcePasswordChange from DB (can change mid-session)
      if (token.id) {
        try {
          const { rows } = await db.query(
            "SELECT role, full_name, force_password_change, is_active FROM users WHERE id=$1",
            [token.id],
          );
          if (rows[0]?.is_active) {
            token.role = rows[0].role;
            token.name = rows[0].full_name;
            token.forcePasswordChange = rows[0].force_password_change;
          } else {
            // Deactivated or deleted mid-session: no role, so every role
            // check refuses and requireAuth sends them to login ([HSLD-13-ST2]).
            token.role = "inactive";
          }
        } catch {}
      }
      return token;
    },
    async session({ session, token }) {
      // Pass custom fields from JWT to session
      session.user.id = token.id;
      session.user.name = token.name as string;
      session.user.role = token.role;
      session.user.forcePasswordChange = token.forcePasswordChange;
      return session;
    },
  },

  pages: {
    signIn: "/login",
  },

  session: {
    strategy: "jwt",
    maxAge: 8 * 60 * 60, // 8 hours (matches old dashboard)
  },

  secret: process.env.NEXTAUTH_SECRET,
};
