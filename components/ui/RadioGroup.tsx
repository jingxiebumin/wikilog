export type RadioOptionProps = {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  onChange: (value: string) => void;
  disabled?: boolean;
};

type RadioOptionData = Pick<RadioOptionProps, "value" | "label" | "disabled">;

type RadioGroupProps = {
  name: string;
  value: string;
  options: RadioOptionData[];
  onValueChange: (value: string) => void;
};

const optionClass = "inline-flex items-center gap-2 cursor-pointer select-none text-sm text-zinc-700 hover:text-gray-900 transition-colors";
const inputClass = "!w-4 !h-4 shrink-0 m-0 accent-[#1B4332] border-zinc-300 text-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/20 focus:ring-offset-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

export function RadioOption({ name, value, label, checked, onChange, disabled = false }: RadioOptionProps) {
  return (
    <label className={optionClass}>
      <input
        checked={checked}
        className={inputClass}
        disabled={disabled}
        name={name}
        onChange={() => onChange(value)}
        type="radio"
        value={value}
      />
      {label}
    </label>
  );
}

export function RadioGroup({ name, value, options, onValueChange }: RadioGroupProps) {
  return (
    <div className="flex flex-wrap items-center gap-6">
      {options.map((option) => (
        <RadioOption
          key={option.value}
          {...option}
          checked={value === option.value}
          name={name}
          onChange={onValueChange}
        />
      ))}
    </div>
  );
}
