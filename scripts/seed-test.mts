import { seedDatabase } from '../prisma/seed.mts';
import './assert-test-database.mts';

await seedDatabase();
