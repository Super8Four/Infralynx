export const componentNames = [
  "console-ports",
  "console-server-ports",
  "power-ports",
  "power-outlets",
  "cooling-intakes",
  "cooling-outflows",
  "interfaces",
  "rear-ports",
  "front-ports",
  "module-bays",
  "device-bays",
  "inventory-items",
];
export const templatePath = (name: string) =>
  "dcim/" + name.slice(0, -1) + "-templates";
