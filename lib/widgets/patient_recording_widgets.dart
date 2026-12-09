import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../l10n/app_strings.dart';
import '../models/patient_recording.dart';
import '../providers/glove_data_provider.dart';
import 'app_components.dart';

class PatientIdField extends StatelessWidget {
  const PatientIdField({
    super.key,
    required this.controller,
    required this.onSubmit,
    this.enabled = true,
    this.onChanged,
  });

  final TextEditingController controller;
  final VoidCallback onSubmit;
  final bool enabled;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) => TextFormField(
    controller: controller,
    enabled: enabled,
    maxLength: 64,
    autocorrect: false,
    enableSuggestions: false,
    textInputAction: TextInputAction.done,
    decoration: InputDecoration(
      border: const OutlineInputBorder(),
      labelText: context.strings.patientId,
    ),
    validator: (value) => isPatientIdValid(value?.trim() ?? '')
        ? null
        : context.strings.patientIdFormat,
    onFieldSubmitted: (_) => onSubmit(),
    onChanged: onChanged,
  );
}

class PatientRecordingStatus extends StatelessWidget {
  const PatientRecordingStatus({super.key});

  @override
  Widget build(BuildContext context) {
    final (patient, received, saving, delayed) = context.select(
      (GloveDataProvider p) => (
        p.patientId,
        p.patientRecorder?.activeReadingCount ?? 0,
        (p.patientRecorder?.waitingCount ?? 0) > 0,
        p.patientRecorder?.isDelayed ?? false,
      ),
    );
    if (patient == null && !saving && !delayed) return const SizedBox.shrink();

    final strings = context.strings;
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 880),
        child: ClinicalCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (patient != null)
                Row(
                  children: [
                    const Icon(Icons.fiber_manual_record_rounded, size: 14),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(strings.patientRecordingActive(patient)),
                    ),
                    const SizedBox(width: 10),
                    Text('$received ${strings.readings}'),
                  ],
                ),
              if (delayed || (patient == null && saving))
                Semantics(
                  liveRegion: true,
                  child: Text(
                    delayed
                        ? strings.patientSaveDelayed
                        : strings.patientSavingReadings,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
