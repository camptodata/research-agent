import {
  PersonProfile,
  CompanyProfile,
  WorkerResult,
  BudgetReport,
} from "../types";
import { SpecterClient } from "../blocks/sources/specter";
import { LinkedInClient } from "../blocks/sources/linkedin";

interface ProfileBuilderInput {
  people?: Array<{ name: string; linkedinUrl?: string }>;
  companies?: Array<{ name: string; domain?: string; linkedinUrl?: string }>;
}

export async function runProfileBuilder(
  input: ProfileBuilderInput,
  budget: BudgetReport,
  specter: SpecterClient,
  linkedin: LinkedInClient,
): Promise<WorkerResult<{ people: PersonProfile[]; companies: CompanyProfile[] }>> {
  const warnings: string[] = [];
  const people: PersonProfile[] = [];
  const companies: CompanyProfile[] = [];

  // Build person profiles
  for (const person of input.people || []) {
    const profile = await buildPersonProfile(person, budget, specter, linkedin, warnings);
    people.push(profile);
  }

  // Build company profiles
  for (const company of input.companies || []) {
    const profile = await buildCompanyProfile(company, budget, specter, linkedin, warnings);
    companies.push(profile);
  }

  return { ok: true, data: { people, companies }, warnings };
}

// ── Person profile (no LLM) ────────────────────────────────────────────────

async function buildPersonProfile(
  input: { name: string; linkedinUrl?: string },
  budget: BudgetReport,
  specter: SpecterClient,
  linkedin: LinkedInClient,
  warnings: string[],
): Promise<PersonProfile> {
  let liProfile = null;
  let specterPerson = null;

  // LinkedIn scrape
  if (input.linkedinUrl && budget.linkedin.used < budget.linkedin.max) {
    try {
      liProfile = await linkedin.scrapeProfile(input.linkedinUrl);
      budget.linkedin.used++;
    } catch (err) {
      warnings.push(`LinkedIn scrape failed for ${input.name}: ${err}`);
    }
  }

  // Specter enrichment
  if (input.linkedinUrl) {
    try {
      specterPerson = await specter.enrichPerson(input.linkedinUrl);
    } catch (err) {
      warnings.push(`Specter person enrichment failed for ${input.name}: ${err}`);
    }
  }

  return {
    name: liProfile?.name || specterPerson?.full_name || input.name,
    linkedinUrl: input.linkedinUrl || specterPerson?.linkedin_url || null,
    headline: liProfile?.headline || specterPerson?.headline || null,
    location: liProfile?.location || specterPerson?.location || null,
    experience: liProfile?.experience || (specterPerson?.experience || []).map((e) => ({
      company: e.company,
      title: e.title,
      startDate: e.start_date,
      endDate: e.end_date,
    })),
    education: liProfile?.education || (specterPerson?.education || []).map((e) => ({
      institution: e.institution,
      degree: e.degree,
      field: e.field,
    })),
    specterData: specterPerson,
  };
}

// ── Company profile (no LLM) ───────────────────────────────────────────────

async function buildCompanyProfile(
  input: { name: string; domain?: string; linkedinUrl?: string },
  budget: BudgetReport,
  specter: SpecterClient,
  linkedin: LinkedInClient,
  warnings: string[],
): Promise<CompanyProfile> {
  let specterCompany = null;
  let linkedinData = null;

  // Specter enrichment
  if (input.domain || input.linkedinUrl) {
    try {
      specterCompany = await specter.enrichCompany({
        domain: input.domain,
        linkedinUrl: input.linkedinUrl,
      });
    } catch (err) {
      warnings.push(`Specter company enrichment failed for ${input.name}: ${err}`);
    }
  }

  // LinkedIn company page
  if (input.linkedinUrl && budget.linkedin.used < budget.linkedin.max) {
    try {
      linkedinData = await linkedin.scrapeCompanyPage(input.linkedinUrl);
      budget.linkedin.used++;
    } catch (err) {
      warnings.push(`LinkedIn company scrape failed for ${input.name}: ${err}`);
    }
  }

  return {
    name: specterCompany?.name || input.name,
    domain: specterCompany?.domain || input.domain || null,
    description: specterCompany?.description || linkedinData?.description || null,
    sector: specterCompany?.sector || null,
    stage: specterCompany?.growth_stage || null,
    fundingTotal: specterCompany?.funding?.total_raised || null,
    employeeCount:
      specterCompany?.traction_metrics?.employee_count ||
      linkedinData?.employeeCount ||
      null,
    founders: (specterCompany?.founder_info || []).map((f) => f.name),
    specterData: specterCompany,
    linkedinData,
  };
}
