export type UsageType = "residential" | "commercial";
export type ApartmentStatus = "available" | "reserved" | "handed_over" | "sold" | "rented" | "company_use";
export type FormMode = "create" | "edit" | null;


export type ApartmentFormData = {
  project_id: string;
  township_id: string;
  apartment_code: string;
  usage_type: UsageType;
  block_number: string;
  block_name: string;
  phase: string;
  unit_number: string;
  floor_number: string;
  bedrooms: number;
  halls: number;
  bathrooms: number;
  kitchens: number;
  balcony: "yes" | "no";
  area_sqm: string;
  apartment_shape: string;
  corridor: string;
  north_boundary: string;
  south_boundary: string;
  east_boundary: string;
  west_boundary: string;
  status: ApartmentStatus;
  qr_code: string;
  additional_info: string;
  attachment_files: File[];
};

export const createEmptyApartmentForm = (): ApartmentFormData => ({
  project_id: "",
  township_id: "",
  apartment_code: "",
  usage_type: "residential",
  block_number: "",
  block_name: "",
  phase: "",
  unit_number: "",
  floor_number: "",
  bedrooms: 0,
  halls: 0,
  bathrooms: 0,
  kitchens: 0,
  balcony: "no",
  area_sqm: "",
  apartment_shape: "",
  corridor: "",
  north_boundary: "",
  south_boundary: "",
  east_boundary: "",
  west_boundary: "",
  status: "available",
  qr_code: "",
  additional_info: "",
  attachment_files: [],
});
