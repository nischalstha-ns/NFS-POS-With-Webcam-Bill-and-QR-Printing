-- Optional API-key expiry (audit 70). Additive; existing keys get NULL = no expiry.
ALTER TABLE "ApiKey" ADD COLUMN "expiresAt" DATETIME;
