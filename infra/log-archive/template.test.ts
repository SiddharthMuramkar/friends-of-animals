import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Static checks of the CloudFormation template that builds the archive
// (#320). They hold the security choices in place; the same properties are
// checked again against the live stack by the steps in ./README.md.

type Resource = {
  Type: string;
  Properties: Record<string, any>;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
};
const text = readFileSync(new URL("./template.json", import.meta.url), "utf8");
const template = JSON.parse(text) as {
  Parameters: Record<string, Record<string, unknown>>;
  Rules: Record<string, any>;
  Resources: Record<string, Resource>;
  Outputs: Record<string, unknown>;
};
const resources = Object.values(template.Resources);
const ofType = (type: string) => resources.filter((r) => r.Type === type);
const one = (type: string) => {
  const found = ofType(type);
  expect(found, type).toHaveLength(1);
  return found[0]!;
};
const statements = (resource: Resource) =>
  (resource.Properties.PolicyDocument?.Statement ??
    resource.Properties.Policies?.flatMap(
      (p: any) => p.PolicyDocument.Statement
    )) as Record<string, any>[];

describe("log archive template", () => {
  it("can only be deployed in Mumbai (ap-south-1)", () => {
    const assertions = Object.values(template.Rules).flatMap(
      (rule) => rule.Assertions
    );
    expect(assertions).toContainEqual(
      expect.objectContaining({
        Assert: { "Fn::Equals": [{ Ref: "AWS::Region" }, "ap-south-1"] },
      })
    );
  });

  it("keeps the bucket private, encrypted and kept when the stack goes", () => {
    const bucket = one("AWS::S3::Bucket");
    expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    });
    expect(bucket.Properties.OwnershipControls).toEqual({
      Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }],
    });
    expect(
      bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0]
        .ServerSideEncryptionByDefault.SSEAlgorithm
    ).toBe("AES256");
    expect(
      bucket.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0]
        .BucketKeyEnabled
    ).toBeUndefined();
    expect(bucket.DeletionPolicy).toBe("Retain");
    expect(bucket.UpdateReplacePolicy).toBe("Retain");
  });

  it("deletes every archived object 365 days after it was written", () => {
    const rules = one("AWS::S3::Bucket").Properties.LifecycleConfiguration
      .Rules as Record<string, any>[];
    expect(rules).toContainEqual(
      expect.objectContaining({ Status: "Enabled", ExpirationInDays: 365 })
    );
    const expiring = rules.find((rule) => rule.ExpirationInDays === 365)!;
    // The whole bucket, not one prefix.
    expect(expiring.Prefix ?? "").toBe("");
    expect(expiring.Filter).toBeUndefined();
  });

  it("refuses plain HTTP, and lets only the owner read and only the receiver write", () => {
    const policy = statements(one("AWS::S3::BucketPolicy"));
    expect(policy).toContainEqual(
      expect.objectContaining({
        Effect: "Allow",
        Principal: { AWS: { Ref: "ReaderPrincipalArn" } },
        Action: "s3:GetObject",
      })
    );
    expect(policy).toContainEqual(
      expect.objectContaining({
        Effect: "Deny",
        Action: "s3:*",
        Condition: { Bool: { "aws:SecureTransport": "false" } },
      })
    );
    expect(policy).toContainEqual(
      expect.objectContaining({
        Effect: "Deny",
        Action: "s3:GetObject",
        Condition: {
          ArnNotEquals: { "aws:PrincipalArn": { Ref: "ReaderPrincipalArn" } },
        },
      })
    );
    expect(policy).toContainEqual(
      expect.objectContaining({
        Effect: "Deny",
        Action: "s3:PutObject",
        Condition: {
          ArnNotEquals: {
            "aws:PrincipalArn": { "Fn::GetAtt": ["ReceiverRole", "Arn"] },
          },
        },
      })
    );
  });

  it("gives the receiver PutObject under its prefix and nothing else in S3", () => {
    const role = template.Resources.ReceiverRole!;
    const s3 = statements(role).filter((s) =>
      [s.Action].flat().some((action: string) => action.startsWith("s3:"))
    );
    expect(s3).toEqual([
      {
        Effect: "Allow",
        Action: "s3:PutObject",
        Resource: {
          "Fn::Sub": "${ArchiveBucket.Arn}/vercel/*",
        },
      },
    ]);
    const fn = one("AWS::Lambda::Function");
    expect(fn.Properties.Environment.Variables.ARCHIVE_PREFIX).toBe("vercel/");
  });

  it("takes the drain secret as a hidden parameter, never a literal", () => {
    expect(template.Parameters.DrainSecret).toMatchObject({
      NoEcho: true,
      MinLength: 32,
    });
    const fn = one("AWS::Lambda::Function");
    expect(fn.Properties.Environment.Variables.DRAIN_SECRET).toEqual({
      Ref: "DrainSecret",
    });
    expect(text).not.toMatch(/AKIA[0-9A-Z]{16}/);
  });

  it("serves the receiver on a public HTTPS URL that checks signatures itself", () => {
    const url = one("AWS::Lambda::Url");
    expect(url.Properties.AuthType).toBe("NONE");
    expect(template.Outputs).toHaveProperty("ReceiverUrl");
  });

  it("keeps the receiver's own CloudWatch logs short, and alerts the owner by email", () => {
    const group = one("AWS::Logs::LogGroup");
    expect(group.Properties.RetentionInDays).toBeLessThanOrEqual(30);
    const alarms = ofType("AWS::CloudWatch::Alarm");
    const metrics = alarms
      .map((alarm) => alarm.Properties.MetricName)
      .sort((a, b) => a.localeCompare(b));
    expect(metrics).toEqual([
      "ArchivedBatchCount",
      "Errors",
      "Url4xxCount",
      "Url5xxCount",
    ]);
    for (const alarm of alarms) {
      expect(alarm.Properties.AlarmActions).toEqual([{ Ref: "AlertTopic" }]);
    }
    const silence = alarms.find(
      (a) => a.Properties.MetricName === "ArchivedBatchCount"
    )!;
    expect(silence.Properties.TreatMissingData).toBe("breaching");
    const storedFilter = one("AWS::Logs::MetricFilter");
    expect(storedFilter.Properties).toMatchObject({
      FilterPattern: '"log-archive: stored"',
      MetricTransformations: [
        {
          MetricNamespace: "FOA/LogArchive",
          MetricName: "ArchivedBatchCount",
          MetricValue: "1",
        },
      ],
    });
    expect(one("AWS::SNS::Subscription").Properties).toMatchObject({
      Protocol: "email",
      Endpoint: { Ref: "AlertEmail" },
    });
  });
});
