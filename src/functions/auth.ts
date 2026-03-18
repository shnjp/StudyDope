import { google } from "googleapis";

export function createGoogleAuth(scopes: string[]) {
  const keyJson = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!keyJson) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");
  }
  const credentials = JSON.parse(keyJson) as object;
  return new google.auth.GoogleAuth({ credentials, scopes });
}
