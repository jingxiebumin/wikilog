type TabOption = {
  value: string;
  label: string;
};

type TabsProps = {
  ariaLabel: string;
  items: TabOption[];
  value: string;
  onValueChange: (value: string) => void;
};

const tabBaseClass = "appearance-none bg-transparent !border-0 !border-b-2 !rounded-none !shadow-none !min-h-0 !min-w-0 px-1 pb-2.5 text-sm transition-colors cursor-pointer focus:outline-none";
const activeTabClass = "!border-[#1B4332] text-[#1B4332] font-semibold";
const inactiveTabClass = "!border-transparent text-zinc-500 hover:text-zinc-900";

export function Tabs({ ariaLabel, items, value, onValueChange }: TabsProps) {
  return (
    <div aria-label={ariaLabel} className="flex items-center gap-6 border-b border-zinc-200/80 mb-6" role="tablist">
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            aria-selected={active}
            className={`${tabBaseClass} ${active ? activeTabClass : inactiveTabClass}`}
            onClick={() => onValueChange(item.value)}
            role="tab"
            type="button"
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
