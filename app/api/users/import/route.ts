import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { chunk } from '@/lib/api-utils';
import { isValidEmail, placeholderEmail } from '@/lib/customer-contact';
import { user } from '@/lib/schema';
import { inArray } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import * as XLSX from 'xlsx';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5000;

interface ImportResult {
  total: number;
  success: number;
  errors: string[];
}

// Helper function to parse CSV
function parseCSV(csvText: string): string[][] {
  const lines = csvText.split('\n');
  const result: string[][] = [];
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    
    const row: string[] = [];
    let current = '';
    let inQuotes = false;
    
    for (let j = 0; j < line.length; j++) {
      const char = line[j];
      
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        row.push(current.trim().replace(/^"|"$/g, ''));
        current = '';
      } else {
        current += char;
      }
    }
    
    row.push(current.trim().replace(/^"|"$/g, ''));
    result.push(row);
  }
  
  return result;
}

// Helper function to parse date
function parseDate(dateStr: string): Date | null {
  if (!dateStr) return new Date();
  
  // Try various date formats
  const formats = [
    // YYYY-MM-DD
    /^\d{4}-\d{2}-\d{2}$/,
    // MM/DD/YYYY
    /^\d{1,2}\/\d{1,2}\/\d{4}$/,
    // DD/MM/YYYY
    /^\d{1,2}\/\d{1,2}\/\d{4}$/,
  ];
  
  for (const format of formats) {
    if (format.test(dateStr)) {
      const date = new Date(dateStr);
      if (!isNaN(date.getTime())) {
        return date;
      }
    }
  }
  
  return new Date(); // Default to current date if parsing fails
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    const fileName = file instanceof File ? file.name.toLowerCase() : '';
    
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'File too large. Maximum size is 5 MB.' }, { status: 400 });
    }
    
    let rows: string[][];
    
    // Parse file based on type
    if (fileName.endsWith('.csv')) {
      const fileContent = await file.text();
      rows = parseCSV(fileContent);
    } else if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
      // Parse Excel file
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, {
        sheetRows: MAX_ROWS + 2, // header, the allowed rows and one more to notice an over-long file
        dense: true,
        cellFormula: false,
        cellHTML: false,
        bookVBA: false,
      });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      
      // Convert to array of arrays
      const jsonData = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, blankrows: false });
      // Cells can be numbers (phone numbers usually are) or empty
      rows = jsonData.map((row) => Array.from(row, (cell) => (cell === null || cell === undefined ? '' : String(cell))));
    } else {
      return NextResponse.json({ 
        error: 'Unsupported file format. Please use CSV, XLS, or XLSX files.' 
      }, { status: 400 });
    }
    
    if (rows.length === 0) {
      return NextResponse.json({ error: 'File is empty' }, { status: 400 });
    }
    if (rows.length - 1 > MAX_ROWS) {
      return NextResponse.json({ error: `Too many rows. Import at most ${MAX_ROWS} customers at a time.` }, { status: 400 });
    }
    
    // Get headers (first row)
    const headers = rows[0].map(h => h.toLowerCase().trim());
    const dataRows = rows.slice(1);
    
    // Validate required columns - name is required, but either email or phone must be present
    if (!headers.includes('name')) {
      return NextResponse.json({ 
        error: 'Missing required column: name' 
      }, { status: 400 });
    }
    
    if (!headers.includes('email') && !headers.includes('phone')) {
      return NextResponse.json({ 
        error: 'Either email or phone column must be present' 
      }, { status: 400 });
    }
    
    // Get column indices
    const nameIndex = headers.indexOf('name');
    const phoneIndex = headers.indexOf('phone');
    const emailIndex = headers.indexOf('email');
    const notesIndex = headers.indexOf('notes');
    const dateCreatedIndex = headers.findIndex((header) => header === 'date created' || header === 'datecreated');
    
    const result: ImportResult = {
      total: dataRows.length,
      success: 0,
      errors: []
    };
    
    // Collect the valid rows first, so that existing customers can be looked up in one go
    const candidates: { rowNum: number; email: string; phone: string; values: typeof user.$inferInsert }[] = [];
    dataRows.forEach((row, i) => {
      const rowNum = i + 2; // +2 because we skipped header and arrays are 0-indexed
      const cell = (index: number) => (index >= 0 ? (row[index] ?? '').trim() : '');
      const name = cell(nameIndex);
      const phone = cell(phoneIndex);
      const email = cell(emailIndex);
      const notes = cell(notesIndex);

      let problem = '';
      if (!name) problem = 'Name is required';
      else if (!email && !phone) problem = 'Either email or phone is required';
      else if (email && !isValidEmail(email)) problem = 'Invalid email format';
      else if (name.length > 255 || email.length > 255 || phone.length > 20 || notes.length > 10_000) problem = 'A value is too long';
      if (problem) {
        result.errors.push(`Row ${rowNum}: ${problem}`);
        return;
      }

      candidates.push({
        rowNum,
        email: email.toLowerCase(),
        phone,
        values: {
          id: uuidv4(),
          name,
          email: email || placeholderEmail(phone),
          phone: phone || null,
          note: notes || null,
          userType: 'customer',
          status: 'pending',
          createdAt: parseDate(cell(dateCreatedIndex)),
          updatedAt: new Date(),
        },
      });
    });

    const takenEmails = new Set<string>();
    const takenPhones = new Set<string>();
    for (const part of chunk(candidates, 500)) {
      const emails = part.flatMap((candidate) => candidate.email || []);
      const phones = part.flatMap((candidate) => candidate.phone || []);
      const [byEmail, byPhone] = await Promise.all([
        emails.length ? db.select({ email: user.email }).from(user).where(inArray(user.email, emails)) : [],
        phones.length ? db.select({ phone: user.phone }).from(user).where(inArray(user.phone, phones)) : [],
      ]);
      byEmail.forEach((row) => takenEmails.add((row.email ?? '').toLowerCase()));
      byPhone.forEach((row) => takenPhones.add(row.phone ?? ''));
    }

    const accepted = candidates.filter(({ rowNum, email, phone }) => {
      if (email && takenEmails.has(email)) {
        result.errors.push(`Row ${rowNum}: User with email ${email} already exists`);
        return false;
      }
      if (phone && takenPhones.has(phone)) {
        result.errors.push(`Row ${rowNum}: User with phone ${phone} already exists`);
        return false;
      }
      // Later rows of the same file must not repeat this customer
      if (email) takenEmails.add(email);
      if (phone) takenPhones.add(phone);
      return true;
    });

    for (const part of chunk(accepted, 200)) {
      try {
        await db.insert(user).values(part.map((candidate) => candidate.values));
        result.success += part.length;
      } catch (batchError) {
        // One bad row fails the whole batch: insert these one by one to find it
        console.error('[users/import] batch failed, retrying row by row:', batchError);
        for (const { rowNum, values } of part) {
          try {
            await db.insert(user).values(values);
            result.success++;
          } catch (error) {
            console.error(`[users/import] row ${rowNum}:`, error);
            result.errors.push(`Row ${rowNum}: Failed to import user`);
          }
        }
      }
    }
    
    return NextResponse.json(result);
    
  } catch (error) {
    console.error('Error importing users:', error);
    return NextResponse.json({ 
      error: 'Failed to import users' 
    }, { status: 500 });
  }
}
