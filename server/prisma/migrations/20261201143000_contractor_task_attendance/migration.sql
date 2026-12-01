ALTER TABLE "AttendanceRecord"
ADD COLUMN "personType" TEXT NOT NULL DEFAULT 'employee',
ADD COLUMN "contractorId" TEXT,
ADD COLUMN "contractorName" TEXT,
ADD COLUMN "taskId" TEXT,
ADD COLUMN "taskName" TEXT;

CREATE INDEX "AttendanceRecord_contractorId_projectId_date_idx"
ON "AttendanceRecord"("contractorId", "projectId", "date");

CREATE INDEX "AttendanceRecord_taskId_date_idx"
ON "AttendanceRecord"("taskId", "date");
