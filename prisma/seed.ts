import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding PromoPartners CRM & Portal database...');

  // 1. Roles
  const roleData = [
    { name: 'admin', description: 'Full system administrator' },
    { name: 'manager', description: 'Department & project manager' },
    { name: 'employee', description: 'Internal staff / executive' },
    { name: 'intern', description: 'Intern / trainee' },
    { name: 'customer', description: 'Client portal user' },
  ];

  const roles: Record<string, string> = {};
  for (const r of roleData) {
    const role = await prisma.role.upsert({
      where: { name: r.name },
      update: { description: r.description },
      create: r,
    });
    roles[r.name] = role.id;
  }

  // 2. Permissions
  const permissionList = [
    { permissionKey: 'users.manage', module: 'users', description: 'Manage users & roles' },
    { permissionKey: 'employees.view', module: 'employees', description: 'View employees' },
    { permissionKey: 'employees.manage', module: 'employees', description: 'Create & edit employees' },
    { permissionKey: 'attendance.mark', module: 'employees', description: 'Mark own attendance' },
    { permissionKey: 'attendance.manage', module: 'employees', description: 'Manage all attendance' },
    { permissionKey: 'leaves.request', module: 'employees', description: 'Submit leave requests' },
    { permissionKey: 'leaves.approve', module: 'employees', description: 'Approve or reject leave requests' },
    { permissionKey: 'crm.view', module: 'crm', description: 'View enquiries & customers' },
    { permissionKey: 'crm.manage', module: 'crm', description: 'Manage enquiries, proposals & customers' },
    { permissionKey: 'projects.view', module: 'projects', description: 'View projects & tasks' },
    { permissionKey: 'projects.manage', module: 'projects', description: 'Create & manage projects & tasks' },
    { permissionKey: 'billing.view', module: 'billing', description: 'View invoices & payments' },
    { permissionKey: 'billing.manage', module: 'billing', description: 'Create invoices & record payments' },
    { permissionKey: 'reports.view', module: 'reports', description: 'View analytics & audit logs' },
  ];

  const permissions: Record<string, string> = {};
  for (const p of permissionList) {
    const perm = await prisma.permission.upsert({
      where: { permissionKey: p.permissionKey },
      update: { module: p.module, description: p.description },
      create: p,
    });
    permissions[p.permissionKey] = perm.id;
  }

  // Assign all permissions to admin
  for (const permId of Object.values(permissions)) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: roles.admin, permissionId: permId } },
      update: {},
      create: { roleId: roles.admin, permissionId: permId },
    });
  }

  // Assign employee permissions
  const employeePermKeys = [
    'employees.view',
    'attendance.mark',
    'leaves.request',
    'crm.view',
    'projects.view',
  ];
  for (const key of employeePermKeys) {
    for (const rName of ['employee', 'intern']) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: roles[rName], permissionId: permissions[key] } },
        update: {},
        create: { roleId: roles[rName], permissionId: permissions[key] },
      });
    }
  }

  // 3. Departments
  const marketingDept = await prisma.department.upsert({
    where: { departmentName: 'Marketing & Growth' },
    update: {},
    create: { departmentName: 'Marketing & Growth' },
  });
  const techDept = await prisma.department.upsert({
    where: { departmentName: 'Technology & Engineering' },
    update: {},
    create: { departmentName: 'Technology & Engineering' },
  });

  // 4. Users (Password: 123000)
  const passwordHash = await bcrypt.hash('123000', 10);

  const adminUser = await prisma.user.upsert({
    where: { email: 'admin@promopartners.com' },
    update: {},
    create: {
      name: 'PromoPartners Admin',
      email: 'admin@promopartners.com',
      phone: '+91 98765 43210',
      passwordHash,
      status: 'active',
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: adminUser.id, roleId: roles.admin } },
    update: {},
    create: { userId: adminUser.id, roleId: roles.admin },
  });

  const adminEmp = await prisma.employee.upsert({
    where: { userId: adminUser.id },
    update: {},
    create: {
      userId: adminUser.id,
      employeeCode: 'PP-EMP-001',
      departmentId: marketingDept.id,
      designation: 'Managing Director',
      joiningDate: new Date('2025-01-01'),
      salary: 120000,
      employmentStatus: 'active',
    },
  });

  await prisma.department.update({
    where: { id: marketingDept.id },
    data: { managerId: adminEmp.id },
  });

  const internUser = await prisma.user.upsert({
    where: { email: 'intern@promopartners.com' },
    update: {},
    create: {
      name: 'Aarav Sharma',
      email: 'intern@promopartners.com',
      phone: '+91 98111 22334',
      passwordHash,
      status: 'active',
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: internUser.id, roleId: roles.intern } },
    update: {},
    create: { userId: internUser.id, roleId: roles.intern },
  });
  const internEmp = await prisma.employee.upsert({
    where: { userId: internUser.id },
    update: {},
    create: {
      userId: internUser.id,
      employeeCode: 'PP-INT-002',
      departmentId: techDept.id,
      designation: 'Growth & Web Intern',
      joiningDate: new Date('2026-01-15'),
      salary: 15000,
      employmentStatus: 'intern',
    },
  });

  const customerUser = await prisma.user.upsert({
    where: { email: 'customer@acme.com' },
    update: {},
    create: {
      name: 'Riya Verma',
      email: 'customer@acme.com',
      phone: '+91 99000 11223',
      passwordHash,
      status: 'active',
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: customerUser.id, roleId: roles.customer } },
    update: {},
    create: { userId: customerUser.id, roleId: roles.customer },
  });

  const customer = await prisma.customer.upsert({
    where: { userId: customerUser.id },
    update: {},
    create: {
      userId: customerUser.id,
      companyName: 'Acme Retail Pvt Ltd',
      contactPerson: 'Riya Verma',
      email: 'customer@acme.com',
      phone: '+91 99000 11223',
      gstNumber: '07AABCU9603R1ZM',
      billingAddress: 'Connaught Place, New Delhi 110001',
    },
  });

  // 5. Services
  const seoService = await prisma.service.create({
    data: {
      serviceName: 'SEO & Performance Marketing',
      description: 'Full-funnel digital marketing, SEO audits, and paid ads management.',
      basePrice: 35000,
      isActive: true,
    },
  });
  await prisma.service.create({
    data: {
      serviceName: 'Web & Mobile App Development',
      description: 'Custom React, React Native, and Node.js enterprise applications.',
      basePrice: 85000,
      isActive: true,
    },
  });

  // 6. Sample Enquiry -> Proposal -> Project -> Task -> Invoice
  const existingEnq = await prisma.enquiry.findUnique({
    where: { enquiryNumber: 'ENQ-2026-001' },
  });
  if (!existingEnq) {
    const enquiry = await prisma.enquiry.create({
      data: {
        enquiryNumber: 'ENQ-2026-001',
        customerId: customer.id,
        serviceId: seoService.id,
        assignedTo: internEmp.id,
        source: 'website',
        subject: 'Q4 Digital Campaign & Landing Page',
        message: 'Looking for an integrated SEO + Meta Ads campaign for our festive launch.',
        status: 'converted',
        priority: 'high',
      },
    });

    const proposal = await prisma.proposal.create({
      data: {
        enquiryId: enquiry.id,
        customerId: customer.id,
        proposalNumber: 'PROP-2026-001',
        totalAmount: 45000,
        status: 'accepted',
        validUntil: new Date('2026-12-31'),
        items: {
          create: [
            {
              serviceId: seoService.id,
              description: 'Festive Performance Marketing Retainer',
              quantity: 1,
              unitPrice: 45000,
              total: 45000,
            },
          ],
        },
      },
    });

    const project = await prisma.project.create({
      data: {
        customerId: customer.id,
        enquiryId: enquiry.id,
        proposalId: proposal.id,
        projectName: 'Acme Festive Growth Campaign',
        projectCode: 'PRJ-2026-001',
        startDate: new Date('2026-11-01'),
        deadline: new Date('2026-12-31'),
        budget: 45000,
        status: 'active',
        members: {
          create: [
            { employeeId: adminEmp.id, projectRole: 'lead' },
            { employeeId: internEmp.id, projectRole: 'marketer' },
          ],
        },
      },
    });

    await prisma.task.create({
      data: {
        projectId: project.id,
        assignedTo: internEmp.id,
        createdBy: adminUser.id,
        title: 'Launch Meta & Google Ad Creatives',
        description: 'Prepare 5 ad variations and configure conversion pixels.',
        priority: 'high',
        status: 'in_progress',
        dueDate: new Date('2026-12-15'),
      },
    });

    await prisma.invoice.create({
      data: {
        customerId: customer.id,
        projectId: project.id,
        invoiceNumber: 'INV-2026-001',
        subtotal: 45000,
        taxAmount: 8100, // 18% GST
        totalAmount: 53100,
        status: 'sent',
        dueDate: new Date('2026-12-20'),
        items: {
          create: [
            {
              description: 'Festive Performance Marketing Retainer (18% GST extra)',
              quantity: 1,
              unitPrice: 45000,
              total: 45000,
            },
          ],
        },
      },
    });
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((e) => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
