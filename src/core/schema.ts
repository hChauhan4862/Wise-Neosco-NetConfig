/**
 * The data model, described once. The Excel template, the import, the
 * comparison preview and the inventory editor are all driven by these tables.
 */

export type CellValue = string | number | boolean | null;
export type Row = Record<string, CellValue>;

export type ColumnType = "text" | "int" | "number" | "bool" | "enum" | "ip" | "cidr" | "vlanlist" | "password";

export interface Column {
  key: string;
  header: string;
  type: ColumnType;
  required?: boolean;
  options?: string[];
  width?: number;
  help: string;
  example?: CellValue;
}

export interface TableDef {
  id: TableId;
  sheet: string;
  title: string;
  /** Columns that identify a row. A different value means a different row. */
  key: string[];
  help: string;
  columns: Column[];
}

export type TableId = "locations" | "networks" | "models" | "vlans" | "switches" | "ports" | "endpoints" | "credentials" | "policies";

