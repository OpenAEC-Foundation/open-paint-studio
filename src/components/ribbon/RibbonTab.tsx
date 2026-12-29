interface RibbonTabProps {
  label: string;
  isActive?: boolean;
  isFileTab?: boolean;
  /** For a tab that opens a panel: whether it is open. */
  expanded?: boolean;
  onClick: () => void;
}

export default function RibbonTab({ label, isActive, isFileTab, expanded, onClick }: RibbonTabProps) {
  return (
    <button
      className={`ribbon-tab${isActive ? " active" : ""}${isFileTab ? " file-tab" : ""}`}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
