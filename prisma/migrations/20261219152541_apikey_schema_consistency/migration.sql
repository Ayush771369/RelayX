/*
  Warnings:

  - Made the column `keyHash` on table `APIKey` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "APIKey" ALTER COLUMN "key" DROP NOT NULL,
ALTER COLUMN "keyHash" SET NOT NULL;
