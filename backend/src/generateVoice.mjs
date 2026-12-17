import { SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  AUDIO_BUCKET,
  TRIPS_TABLE,
  ddbDocClient,
  pollyClient,
  s3Client,
} from "./awsClients.mjs";

const MAX_POLLY_CHARS = 280;
const PRESIGNED_URL_TTL_SECONDS = 3600;

/**
 * Step Functions task: synthesize Hindi voice alert via Amazon Polly (ap-southeast-2),
 * upload private MP3 to S3, return presigned URL, and save on FogModeTrips.
 */
export async function handler(event) {
  const tripId = event?.tripId;
  if (!tripId) {
    throw new Error("Missing tripId in GenerateVoiceAlert input");
  }

  const rawText = String(
    event?.summaryTextHi ||
      `Fog Mode Alert: Trip ${tripId} connection risk update. Kripya dashboard check karein.`
  ).trim();
  const cappedText = rawText.length > MAX_POLLY_CHARS ? `${rawText.slice(0, MAX_POLLY_CHARS - 3)}...` : rawText;

  // ap-southeast-2 supports hi-IN (via AdditionalLanguageCodes) on Kajal (neural) and Aditi (standard).
  const voiceId = process.env.POLLY_VOICE_ID === "Aditi" ? "Aditi" : "Kajal";
  const engine = voiceId === "Aditi" ? "standard" : "neural";

  const pollyRes = await pollyClient.send(
    new SynthesizeSpeechCommand({
      OutputFormat: "mp3",
      Text: cappedText,
      VoiceId: voiceId,
      Engine: engine,
      LanguageCode: "hi-IN",
    })
  );

  if (!pollyRes.AudioStream) {
    throw new Error("Polly returned empty AudioStream");
  }

  const audioBytes = await pollyRes.AudioStream.transformToByteArray();
  const s3Key = `alerts/${tripId}/${Date.now()}.mp3`;

  await s3Client.send(
    new PutObjectCommand({
      Bucket: AUDIO_BUCKET,
      Key: s3Key,
      Body: audioBytes,
      ContentType: "audio/mpeg",
      ServerSideEncryption: "AES256",
    })
  );

  const audioUrl = await getSignedUrl(
    s3Client,
    new GetObjectCommand({
      Bucket: AUDIO_BUCKET,
      Key: s3Key,
    }),
    { expiresIn: PRESIGNED_URL_TTL_SECONDS }
  );

  const generatedAt = new Date().toISOString();

  await ddbDocClient.send(
    new UpdateCommand({
      TableName: TRIPS_TABLE,
      Key: { tripId },
      UpdateExpression:
        "SET pollyAudioUrl = :url, pollyS3Key = :key, pollyVoiceId = :voice, pollyGeneratedAt = :ts, updatedAt = :ts",
      ExpressionAttributeValues: {
        ":url": audioUrl,
        ":key": s3Key,
        ":voice": `${voiceId} (${engine})`,
        ":ts": generatedAt,
      },
    })
  );

  return {
    audioUrl,
    s3Key,
    voiceId,
    engine,
    charCount: cappedText.length,
    generatedAt,
  };
}
