-- Ingreso al colegio (portería). Ejecutar si `npx prisma db push` no se pudo correr.
CREATE TYPE "CampusAttendanceStatus" AS ENUM ('PRESENT', 'LATE');

CREATE TABLE "CampusAttendance" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "scannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" "CampusAttendanceStatus" NOT NULL DEFAULT 'PRESENT',
  "source" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CampusAttendance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CampusAttendance_studentId_date_key" ON "CampusAttendance"("studentId", "date");
CREATE INDEX "CampusAttendance_date_idx" ON "CampusAttendance"("date");
CREATE INDEX "CampusAttendance_studentId_idx" ON "CampusAttendance"("studentId");

ALTER TABLE "CampusAttendance"
  ADD CONSTRAINT "CampusAttendance_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
