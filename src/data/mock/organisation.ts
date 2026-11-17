import type { Department, Employee, Group, Role } from '../../types';

/** Sample organisation: Veridian Finserv Pvt. Ltd. (fictional). */
export const ORGANISATION_NAME = 'Veridian Finserv';

export const departments: Department[] = [
  { id: 'ENG', name: 'Engineering', code: 'ENG', headId: 'E002', costCenter: 'CC-1100', description: 'Product engineering, platform, DevOps and security.', baselineGroupIds: ['G01'] },
  { id: 'DATA', name: 'Data & Analytics', code: 'DATA', headId: 'E007', costCenter: 'CC-1400', description: 'Warehouse, BI and data engineering.', baselineGroupIds: ['G04'] },
  { id: 'FIN', name: 'Finance', code: 'FIN', headId: 'E010', costCenter: 'CC-2100', description: 'Accounting, treasury and vendor payments.', baselineGroupIds: ['G06'] },
  { id: 'HR', name: 'Human Resources', code: 'HR', headId: 'E013', costCenter: 'CC-3100', description: 'People operations and payroll.', baselineGroupIds: ['G09'] },
  { id: 'OPS', name: 'Customer Operations', code: 'OPS', headId: 'E016', costCenter: 'CC-4100', description: 'Customer support and service operations.', baselineGroupIds: ['G10'] },
];

type EmployeeSeed = Omit<Employee, 'activity' | 'hireDate' | 'terminationDate'> & {
  hiredDaysAgo: number;
  terminatedDaysAgo?: number;
  lastLoginDaysAgo: number | null;
  loginCount30d: number;
  offHoursSessions30d?: number;
  rowsRead30d?: number;
  failedLogins30d?: number;
};

export const employeeSeeds: EmployeeSeed[] = [
  { id: 'E001', name: 'Ananya Iyer', email: 'ananya.iyer@veridian.example', title: 'Head of Security & Access Governance', departmentId: 'ENG', managerId: 'E002', status: 'active', accountType: 'human', location: 'Bengaluru', groupIds: [], roleIds: [], hiredDaysAgo: 1460, lastLoginDaysAgo: 0, loginCount30d: 44, rowsRead30d: 1_200 },
  { id: 'E002', name: 'Vikram Desai', email: 'vikram.desai@veridian.example', title: 'VP Engineering', departmentId: 'ENG', managerId: null, status: 'active', accountType: 'human', location: 'Bengaluru', groupIds: ['G01'], roleIds: [], hiredDaysAgo: 2190, lastLoginDaysAgo: 3, loginCount30d: 12, rowsRead30d: 4_800 },
  { id: 'E003', name: 'Rahul Sharma', email: 'rahul.sharma@veridian.example', title: 'Senior Backend Developer', departmentId: 'ENG', managerId: 'E002', status: 'active', accountType: 'human', location: 'Pune', groupIds: ['G01', 'G03'], roleIds: [], hiredDaysAgo: 980, lastLoginDaysAgo: 0, loginCount30d: 61, rowsRead30d: 182_000 },
  { id: 'E004', name: 'Meera Nair', email: 'meera.nair@veridian.example', title: 'Lead Database Administrator', departmentId: 'ENG', managerId: 'E002', status: 'active', accountType: 'human', location: 'Bengaluru', groupIds: ['G01', 'G02'], roleIds: [], hiredDaysAgo: 1720, lastLoginDaysAgo: 0, loginCount30d: 77, offHoursSessions30d: 6, rowsRead30d: 410_000 },
  { id: 'E005', name: 'Arjun Mehta', email: 'arjun.mehta@veridian.example', title: 'DevOps Engineer', departmentId: 'ENG', managerId: 'E002', status: 'active', accountType: 'human', location: 'Pune', groupIds: ['G01', 'G03'], roleIds: [], hiredDaysAgo: 610, lastLoginDaysAgo: 1, loginCount30d: 39, offHoursSessions30d: 4, rowsRead30d: 22_000 },
  { id: 'E006', name: 'Sneha Kapoor', email: 'sneha.kapoor@veridian.example', title: 'QA Engineer', departmentId: 'ENG', managerId: 'E002', status: 'active', accountType: 'human', location: 'Hyderabad', groupIds: ['G01'], roleIds: [], hiredDaysAgo: 400, lastLoginDaysAgo: 2, loginCount30d: 25, rowsRead30d: 9_400 },
  { id: 'E007', name: 'Karthik Rao', email: 'karthik.rao@veridian.example', title: 'Head of Data & Analytics', departmentId: 'DATA', managerId: null, status: 'active', accountType: 'human', location: 'Bengaluru', groupIds: ['G04'], roleIds: [], hiredDaysAgo: 1300, lastLoginDaysAgo: 1, loginCount30d: 20, rowsRead30d: 60_000 },
  { id: 'E008', name: 'Divya Menon', email: 'divya.menon@veridian.example', title: 'Senior Data Analyst', departmentId: 'DATA', managerId: 'E007', status: 'active', accountType: 'human', location: 'Chennai', groupIds: ['G04'], roleIds: [], hiredDaysAgo: 720, lastLoginDaysAgo: 0, loginCount30d: 52, rowsRead30d: 640_000 },
  { id: 'E009', name: 'Rohan Gupta', email: 'rohan.gupta@veridian.example', title: 'Data Engineer', departmentId: 'DATA', managerId: 'E007', status: 'active', accountType: 'human', location: 'Bengaluru', groupIds: ['G04', 'G05'], roleIds: [], hiredDaysAgo: 530, lastLoginDaysAgo: 0, loginCount30d: 58, offHoursSessions30d: 19, rowsRead30d: 4_200_000, failedLogins30d: 3 },
  { id: 'E010', name: 'Priya Venkatesh', email: 'priya.venkatesh@veridian.example', title: 'Finance Director', departmentId: 'FIN', managerId: null, status: 'active', accountType: 'human', location: 'Mumbai', groupIds: ['G07'], roleIds: [], hiredDaysAgo: 2400, lastLoginDaysAgo: 2, loginCount30d: 15, rowsRead30d: 2_100 },
  { id: 'E011', name: 'Amit Patel', email: 'amit.patel@veridian.example', title: 'Senior Accountant', departmentId: 'FIN', managerId: 'E010', status: 'active', accountType: 'human', location: 'Mumbai', groupIds: ['G06', 'G07'], roleIds: [], hiredDaysAgo: 1100, lastLoginDaysAgo: 0, loginCount30d: 47, rowsRead30d: 38_000 },
  { id: 'E012', name: 'Neha Joshi', email: 'neha.joshi@veridian.example', title: 'Financial Analyst', departmentId: 'FIN', managerId: 'E010', status: 'active', accountType: 'human', location: 'Mumbai', groupIds: ['G06'], roleIds: [], hiredDaysAgo: 640, lastLoginDaysAgo: 1, loginCount30d: 33, rowsRead30d: 51_000 },
  { id: 'E013', name: 'Sanjay Kulkarni', email: 'sanjay.kulkarni@veridian.example', title: 'HR Director', departmentId: 'HR', managerId: null, status: 'active', accountType: 'human', location: 'Pune', groupIds: ['G08', 'G09'], roleIds: [], hiredDaysAgo: 1900, lastLoginDaysAgo: 4, loginCount30d: 9, rowsRead30d: 900 },
  { id: 'E014', name: 'Kavya Reddy', email: 'kavya.reddy@veridian.example', title: 'Payroll Specialist', departmentId: 'HR', managerId: 'E013', status: 'active', accountType: 'human', location: 'Hyderabad', groupIds: ['G08', 'G09'], roleIds: [], hiredDaysAgo: 870, lastLoginDaysAgo: 0, loginCount30d: 41, rowsRead30d: 12_500 },
  { id: 'E015', name: 'Farhan Qureshi', email: 'farhan.qureshi@veridian.example', title: 'HR Generalist', departmentId: 'HR', managerId: 'E013', status: 'active', accountType: 'human', location: 'Delhi', groupIds: ['G09'], roleIds: [], hiredDaysAgo: 760, lastLoginDaysAgo: 124, loginCount30d: 0 },
  { id: 'E016', name: 'Lakshmi Pillai', email: 'lakshmi.pillai@veridian.example', title: 'Head of Customer Operations', departmentId: 'OPS', managerId: null, status: 'active', accountType: 'human', location: 'Chennai', groupIds: ['G10'], roleIds: [], hiredDaysAgo: 1500, lastLoginDaysAgo: 2, loginCount30d: 14, rowsRead30d: 3_300 },
  { id: 'E017', name: 'Deepak Verma', email: 'deepak.verma@veridian.example', title: 'Support Team Lead', departmentId: 'OPS', managerId: 'E016', status: 'active', accountType: 'human', location: 'Chennai', groupIds: ['G10'], roleIds: [], hiredDaysAgo: 980, lastLoginDaysAgo: 0, loginCount30d: 49, rowsRead30d: 28_000 },
  { id: 'E018', name: 'Pooja Bhat', email: 'pooja.bhat@veridian.example', title: 'Customer Support Specialist', departmentId: 'OPS', managerId: 'E017', status: 'active', accountType: 'human', location: 'Chennai', groupIds: ['G10'], roleIds: [], hiredDaysAgo: 210, lastLoginDaysAgo: 0, loginCount30d: 55, rowsRead30d: 19_000 },
  { id: 'E019', name: 'Suresh Iyengar', email: 'suresh.iyengar@veridian.example', title: 'Data Engineer (former)', departmentId: 'DATA', managerId: 'E007', status: 'terminated', accountType: 'human', location: 'Bengaluru', groupIds: ['G04', 'G05'], roleIds: [], hiredDaysAgo: 1240, terminatedDaysAgo: 46, lastLoginDaysAgo: 49, loginCount30d: 0 },
  { id: 'E020', name: 'BI Reporting (shared login)', email: 'bi-reporting@veridian.example', title: 'Shared BI service login', departmentId: 'DATA', managerId: 'E007', status: 'active', accountType: 'shared', location: 'Bengaluru', groupIds: [], roleIds: [], ownerId: 'E007', hiredDaysAgo: 900, lastLoginDaysAgo: 0, loginCount30d: 412, offHoursSessions30d: 9, rowsRead30d: 2_600_000 },
];

export const roles: Role[] = [
  { id: 'R01', name: 'Developer', kind: 'business', description: 'Standard application developer access across core banking and the QA sandbox.', parentRoleIds: ['R02', 'R09'] },
  { id: 'R02', name: 'core_banking_app_rw', kind: 'database', description: 'Application read/write role on core banking tables.', parentRoleIds: ['R03'], nativeName: 'core_banking_app_rw', databaseId: 'DB01' },
  { id: 'R03', name: 'core_banking_readonly', kind: 'database', description: 'Read-only access to the core banking public schema.', parentRoleIds: [], nativeName: 'core_banking_readonly', databaseId: 'DB01' },
  { id: 'R04', name: 'DBA Administrator', kind: 'administrative', description: 'Full administrative control over production relational databases.', parentRoleIds: [] },
  { id: 'R05', name: 'payments_operator', kind: 'database', description: 'Creates vendor payment requests.', parentRoleIds: [], nativeName: 'PAY_OPERATOR', databaseId: 'DB02' },
  { id: 'R06', name: 'payments_approver', kind: 'database', description: 'Approves or rejects vendor payment requests.', parentRoleIds: ['R07'], nativeName: 'PAY_APPROVER', databaseId: 'DB02' },
  { id: 'R07', name: 'payments_viewer', kind: 'database', description: 'Read-only view of the payments schema.', parentRoleIds: [], nativeName: 'PAY_VIEWER', databaseId: 'DB02' },
  { id: 'R08', name: 'Data Analyst', kind: 'business', description: 'Analytical read access to curated warehouse marts.', parentRoleIds: ['R10'] },
  { id: 'R09', name: 'qa_sandbox_full', kind: 'database', description: 'Full DML and DDL in the QA sandbox.', parentRoleIds: [], nativeName: "qa_full", databaseId: 'DB08' },
  { id: 'R10', name: 'warehouse_reader', kind: 'database', description: 'Read curated marts in the analytics warehouse.', parentRoleIds: [], nativeName: 'dwh_reader', databaseId: 'DB06' },
  { id: 'R11', name: 'warehouse_engineer', kind: 'database', description: 'Builds and maintains warehouse pipelines.', parentRoleIds: ['R10'], nativeName: 'dwh_engineer', databaseId: 'DB06' },
  { id: 'R12', name: 'payroll_admin', kind: 'database', description: 'Maintains salary records and runs payroll.', parentRoleIds: ['R13'], nativeName: 'payroll_admin', databaseId: 'DB03' },
  { id: 'R13', name: 'hr_records_reader', kind: 'database', description: 'Reads employee master records.', parentRoleIds: [], nativeName: 'hr_reader', databaseId: 'DB03' },
  { id: 'R14', name: 'crm_support_agent', kind: 'database', description: 'Reads CRM and updates support tickets.', parentRoleIds: [], nativeName: 'crm_agent', databaseId: 'DB05' },
  { id: 'R15', name: 'ledger_accountant', kind: 'database', description: 'Posts and maintains general ledger entries.', parentRoleIds: [], nativeName: 'ledger_accountant', databaseId: 'DB04' },
];

export const groups: Group[] = [
  { id: 'G01', name: 'Engineering Team', description: 'All product and platform engineers.', departmentId: 'ENG', roleIds: ['R01'], ownerId: 'E002' },
  { id: 'G02', name: 'Database Administrators', description: 'Production DBA rota.', departmentId: 'ENG', roleIds: ['R04'], ownerId: 'E001' },
  { id: 'G03', name: 'Platform On-Call', description: 'Engineers on the production on-call rota.', departmentId: 'ENG', roleIds: ['R03'], ownerId: 'E002' },
  { id: 'G04', name: 'Data Team', description: 'Analysts and data engineers.', departmentId: 'DATA', roleIds: ['R08'], ownerId: 'E007' },
  { id: 'G05', name: 'Data Engineering', description: 'Pipeline and warehouse engineers.', departmentId: 'DATA', roleIds: ['R11'], ownerId: 'E007' },
  { id: 'G06', name: 'Finance Operations', description: 'Accounting and payment operations staff.', departmentId: 'FIN', roleIds: ['R05', 'R15'], ownerId: 'E010' },
  { id: 'G07', name: 'Payment Approvers', description: 'Authorised payment approvers (dual control).', departmentId: 'FIN', roleIds: ['R06'], ownerId: 'E010' },
  { id: 'G08', name: 'HR & Payroll', description: 'Payroll processing team.', departmentId: 'HR', roleIds: ['R12'], ownerId: 'E013' },
  { id: 'G09', name: 'HR Team', description: 'All HR staff.', departmentId: 'HR', roleIds: ['R13'], ownerId: 'E013' },
  { id: 'G10', name: 'Customer Support', description: 'Customer support agents and leads.', departmentId: 'OPS', roleIds: ['R14'], ownerId: 'E016' },
];

/** Titles that legitimately hold administrative / DDL privileges in production. */
export const PRIVILEGED_TITLES = ['Database Administrator'];
