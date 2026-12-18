import { describe, expect, it } from "vitest";
import { fakeableImports } from "./project.ts";

describe("what a test may fake (real files from GitHub repos)", () => {
  it("a whole module that is require()d (backend-auth adminController)", () => {
    expect(fakeableImports('const pool = require("../config/db");\nconst fs = require("fs");')).toEqual([{ spec: "../config/db", kind: "cjs" }]);
  });

  it("named and default imports (ai-job-platform authController, authMiddleware)", () => {
    const src = "import {registerUserService, loginUserService} from '../services/authService.js'\nimport { AppError as E } from '../utils/appError.js'\nimport jwt from \"jsonwebtoken\";\nimport path from 'node:path';\nimport * as all from './all.js';";
    expect(fakeableImports(src)).toEqual([
      { spec: "../services/authService.js", kind: "esm", names: ["registerUserService", "loginUserService"] },
      { spec: "../utils/appError.js", kind: "esm", names: ["AppError"] },
      { spec: "jsonwebtoken", kind: "esm", names: ["default"] },
    ]);
  });
});
