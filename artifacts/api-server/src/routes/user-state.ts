import { getAuth } from "@clerk/express";
import { GetHustleStateResponse, SaveHustleStateBody } from "@workspace/api-zod";
import { hustleUserStateTable, db } from "@workspace/db";
import { eq } from "drizzle-orm";
import { Router, type IRouter, type RequestHandler } from "express";

const router: IRouter = Router();

const requireUser: RequestHandler = (req, res, next) => {
  if (!getAuth(req).userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  next();
};

router.get("/me/state", requireUser, async (req, res): Promise<void> => {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const [saved] = await db
    .select()
    .from(hustleUserStateTable)
    .where(eq(hustleUserStateTable.userId, userId))
    .limit(1);

  const response = GetHustleStateResponse.parse({
    state: saved?.state ?? null,
    updatedAt: saved?.updatedAt?.toISOString() ?? null,
  });

  res.json(response);
});

router.post("/me/state", requireUser, async (req, res): Promise<void> => {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const input = SaveHustleStateBody.safeParse(req.body);
  if (!input.success) {
    req.log.warn({ issues: input.error.issues }, "Invalid browser progress import");
    res.status(400).json({
      error: "Invalid Hustle state",
      issues: input.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  const [saved] = await db
    .insert(hustleUserStateTable)
    .values({
      userId,
      state: input.data as unknown as Record<string, unknown>,
    })
    .onConflictDoNothing({ target: hustleUserStateTable.userId })
    .returning();

  if (!saved) {
    res.status(409).json({ error: "Account state already exists" });
    return;
  }

  req.log.info("Browser progress imported");
  res.json(
    GetHustleStateResponse.parse({
      state: saved.state,
      updatedAt: saved.updatedAt.toISOString(),
    }),
  );
});

router.put("/me/state", requireUser, async (req, res): Promise<void> => {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const input = SaveHustleStateBody.safeParse(req.body);
  if (!input.success) {
    req.log.warn({ issues: input.error.issues }, "Invalid Hustle state update");
    res.status(400).json({
      error: "Invalid Hustle state",
      issues: input.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  const [saved] = await db
    .insert(hustleUserStateTable)
    .values({
      userId,
      state: input.data as unknown as Record<string, unknown>,
    })
    .onConflictDoUpdate({
      target: hustleUserStateTable.userId,
      set: {
        state: input.data as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      },
    })
    .returning();

  req.log.info("Hustle state saved");
  res.json(
    GetHustleStateResponse.parse({
      state: saved.state,
      updatedAt: saved.updatedAt.toISOString(),
    }),
  );
});

export default router;
