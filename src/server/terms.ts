import { termsCode, termsMessage, termsVersion } from "../shared";
import { AppError, db } from "./db";

// Each person's agreement to the terms of use, with their confirmation that
// they're 18 or older (docs/data-and-access.md#terms-agreement). Only an
// agreement to the current version counts.

export const termsRefusal = () => new AppError(termsMessage, 403, termsCode);

export async function hasAgreed(userId: string) {
  const { rowCount } = await db.query(
    "SELECT 1 FROM terms_agreement WHERE user_id=$1 AND version=$2",
    [userId, termsVersion],
  );
  return !!rowCount;
}

export async function requireAgreement(userId: string) {
  if (!(await hasAgreed(userId))) throw termsRefusal();
}

// Records that the person agreed to the current version now, replacing an
// agreement to an earlier one. Agreeing again to the same version keeps its
// first time.
export async function agreeToTerms(userId: string) {
  await db.query(
    `INSERT INTO terms_agreement(user_id,version) VALUES($1,$2)
    ON CONFLICT (user_id) DO UPDATE SET version=excluded.version,agreed_at=now()
    WHERE terms_agreement.version<>excluded.version`,
    [userId, termsVersion],
  );
}
