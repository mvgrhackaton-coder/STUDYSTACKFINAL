-- Azure SQL Database Schema Design for AcademiaHub (Migration from Supabase)
-- This script is compatible with Azure SQL Database (T-SQL)

-- 1. Create Subjects Table
CREATE TABLE Subjects (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    Name NVARCHAR(255) NOT NULL,
    Category NVARCHAR(100) NOT NULL, -- 'Assignments', 'Notes', 'Lab Resources', 'Previous Year Question Papers'
    CreatedAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET()
);

-- 2. Create Files Table
CREATE TABLE Files (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    SubjectId UNIQUEIDENTIFIER NOT NULL,
    Category NVARCHAR(100) NOT NULL,
    FileName NVARCHAR(255) NOT NULL,
    FileUrl NVARCHAR(MAX) NOT NULL,
    UploadedAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
    StudentName NVARCHAR(255),
    RollNo NVARCHAR(50),
    UserEmail NVARCHAR(255),
    UnitNo NVARCHAR(50), -- 'Unit 1', 'Unit 2', etc. or 'Mid', 'Sem'
    CONSTRAINT FK_Files_Subjects FOREIGN KEY (SubjectId) REFERENCES Subjects(Id) ON DELETE CASCADE
);

-- 3. Create Reports Table
CREATE TABLE Reports (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    Description NVARCHAR(MAX) NOT NULL,
    ReportedBy NVARCHAR(255),
    UserId UNIQUEIDENTIFIER, -- Can link to Azure AD Object ID or custom User ID
    Reply NVARCHAR(MAX),
    Status NVARCHAR(50) DEFAULT 'Open',
    Timestamp DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT CK_Reports_Status CHECK (Status IN ('Open', 'Resolved', 'Replied'))
);

-- 4. Create Announcements Table
CREATE TABLE Announcements (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    Message NVARCHAR(MAX) NOT NULL,
    Type NVARCHAR(50) DEFAULT 'info',
    IsActive BIT DEFAULT 1,
    CreatedAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
    CONSTRAINT CK_Announcements_Type CHECK (Type IN ('info', 'alert', 'success'))
);

-- 5. Create Checkouts Table (Activity Logs)
CREATE TABLE Checkouts (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    FileId UNIQUEIDENTIFIER,
    FileName NVARCHAR(255),
    Category NVARCHAR(100),
    Timestamp DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
    UserRole NVARCHAR(255) -- Stores "Username (Action)"
);

-- 6. Optional: Custom Users Table (If not using Azure AD)
CREATE TABLE Users (
    Id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    Username NVARCHAR(255) NOT NULL,
    Email NVARCHAR(255) UNIQUE NOT NULL,
    RollNo NVARCHAR(50),
    Role NVARCHAR(50) DEFAULT 'User', -- 'User' or 'Admin'
    CreatedAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET()
);

-- Indexes for performance
CREATE INDEX IX_Files_SubjectId ON Files(SubjectId);
CREATE INDEX IX_Reports_UserId ON Reports(UserId);
CREATE INDEX IX_Subjects_Category ON Subjects(Category);
CREATE INDEX IX_Files_Category ON Files(Category);
